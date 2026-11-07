import type { Demuxer, DemuxResult, EncodedSample, TrackConfig } from '../types.js';
import { PendingBytes, fail, i32, need, text, u32, u64 } from './binary.js';
interface Box { type: string; start: number; data: number; end: number }
function header(b: Uint8Array, p: number, max: number): Box | null {
  if (p+8>b.length) return null;
  let size=u32(b,p), h=8;
  if (size===1) { if(p+16>b.length) return null; size=u64(b,p+8); h=16; }
  if (size<h || size>max) fail('unsupported-mp4-box-size');
  return {type:text(b.subarray(p+4,p+8)),start:p,data:p+h,end:p+size};
}
export function mp4Boxes(b: Uint8Array, start=0, end=b.length): Box[] {
  const out: Box[]=[];
  for(let p=start;p<end;) { const x=header(b,p,b.length); if(!x||x.end>end) fail('truncated-mp4-box'); out.push(x); p=x.end; }
  return out;
}
export class MP4Demuxer implements Demuxer {
  private pending: PendingBytes;
  private config?: TrackConfig;
  private scale=0;
  private track=0;
  private defaults={duration:0,size:0,flags:0};
  private fragment?: {bytes:Uint8Array; offset:number};
  private fresh=true;
  constructor(private mime: string, private maxBytes=32*1024*1024) { this.pending=new PendingBytes(maxBytes); }
  get pendingBytes(): number { return this.pending.data.length+(this.fragment?.bytes.length??0); }
  reset(keepConfig=false): void { this.pending.clear(); this.fragment=undefined; this.fresh=true; if(!keepConfig) this.config=undefined; }
  push(data: Uint8Array): DemuxResult {
    // After loss, only a new append beginning with a complete box boundary is accepted.
    if(this.fresh && this.config && data.length>=8 && !['ftyp','moov','styp','sidx','moof'].includes(text(data.subarray(4,8)))) fail('waiting-mp4-boundary');
    this.fresh=false; this.pending.append(data);
    const result: DemuxResult={samples:[]};
    while(true) {
      const x=header(this.pending.data,0,this.maxBytes); if(!x||x.end>this.pending.data.length) break;
      const offset=this.pending.offset, b=this.pending.take(x.end);
      if(x.type==='moov') { result.config=this.init(b); this.fragment=undefined; }
      else if(x.type==='moof') { if(!this.config) fail('missing-mp4-init'); if(this.fragment) fail('missing-mp4-mdat'); this.fragment={bytes:b,offset}; }
      else if(x.type==='mdat') {
        if(!this.config || !this.fragment) fail('missing-mp4-fragment');
        result.samples.push(...this.media(this.fragment.bytes,this.fragment.offset,b,offset,x.data)); this.fragment=undefined;
      }
    }
    return result;
  }
  private init(b: Uint8Array): TrackConfig {
    const children=(x:Box)=>mp4Boxes(b,x.data,x.end);
    const one=(xs:Box[],t:string):Box=>xs.find(x=>x.type===t)??fail('missing-mp4-'+t);
    const root=one(mp4Boxes(b),'moov'), tracks=children(root).filter(x=>x.type==='trak');
    if(tracks.length!==1) fail('unsupported-mp4-multitrack');
    const trak=tracks[0], tkhd=one(children(trak),'tkhd'); this.track=u32(b,tkhd.data+(b[tkhd.data]===1?20:12));
    const mdia=one(children(trak),'mdia'), mdhd=one(children(mdia),'mdhd');
    this.scale=u32(b,mdhd.data+(b[mdhd.data]===1?20:12)); if(!this.scale) fail('invalid-mp4-timescale');
    const minf=one(children(mdia),'minf'), stbl=one(children(minf),'stbl'), stsd=one(children(stbl),'stsd');
    const entries=mp4Boxes(b,stsd.data+8,stsd.end); if(entries.length!==1||entries[0].type!=='av01') fail('unsupported-mp4-codec');
    const entry=entries[0]; need(b,entry.data,78);
    const width=(b[entry.data+24]<<8)|b[entry.data+25], height=(b[entry.data+26]<<8)|b[entry.data+27];
    const entryChildren=mp4Boxes(b,entry.data+78,entry.end);
    if(entryChildren.some(x=>x.type==='sinf'))fail('unsupported-encrypted-media');
    const av1=entryChildren.find(x=>x.type==='av1C'); if(!av1) fail('missing-av1-config');
    if(av1.end-av1.data<4||b[av1.data]!==0x81)fail('invalid-av1-record');
    const codec=this.mime.match(/codecs\s*=\s*["']?(av01\.[\w.]+)/i)?.[1]; if(!codec||!width||!height) fail('invalid-av1-config');
    const mvex=one(children(root),'mvex'), trex=children(mvex).find(x=>x.type==='trex'&&u32(b,x.data+4)===this.track)??fail('missing-mp4-trex');
    this.defaults={duration:u32(b,trex.data+12),size:u32(b,trex.data+16),flags:u32(b,trex.data+20)};
    // AV1 samples use low-overhead OBU format; like the supplied PoC, no av1C description is passed.
    return this.config={kind:'video',container:'mp4',codec,width,height};
  }
  private media(b: Uint8Array, moofOffset:number, mdat:Uint8Array, mdatOffset:number, payload:number):EncodedSample[] {
    const samples:EncodedSample[]=[];
    const root=mp4Boxes(b)[0], trafs=mp4Boxes(b,root.data,root.end).filter(x=>x.type==='traf');
    if(trafs.length!==1) fail('unsupported-mp4-multitrack');
    const xs=mp4Boxes(b,trafs[0].data,trafs[0].end), tfhd=xs.find(x=>x.type==='tfhd'), tfdt=xs.find(x=>x.type==='tfdt');
    if(xs.some(x=>['senc','saiz','saio'].includes(x.type)))fail('unsupported-encrypted-media');
    if(!tfhd||!tfdt||u32(b,tfhd.data+4)!==this.track) fail('invalid-mp4-track');
    const flags=u32(b,tfhd.data)&0xffffff; let p=tfhd.data+8, base=moofOffset;
    if(flags&1){base=u64(b,p);p+=8;}
    else if(!(flags&0x20000)) fail('unsupported-mp4-implicit-base');
    if(flags&2)p+=4;
    let {duration,size,flags:sampleFlags}=this.defaults;
    if(flags&8){duration=u32(b,p);p+=4;} if(flags&16){size=u32(b,p);p+=4;} if(flags&32){sampleFlags=u32(b,p);p+=4;}
    let dts=b[tfdt.data]===1?u64(b,tfdt.data+4):u32(b,tfdt.data+4), cursor=mdatOffset+payload;
    for(const trun of xs.filter(x=>x.type==='trun')) {
      const f=u32(b,trun.data)&0xffffff, version=b[trun.data], count=u32(b,trun.data+4); p=trun.data+8;
      if(count>10_000||samples.length+count>10_000) fail('mp4-sample-limit');
      if(f&1){cursor=base+i32(b,p);p+=4;}
      let firstFlags:number|undefined; if(f&4){firstFlags=u32(b,p);p+=4;}
      for(let j=0;j<count;j++) {
        let dd=duration,sz=size,sf=j===0&&firstFlags!==undefined?firstFlags:sampleFlags,cto=0;
        if(f&256){dd=u32(b,p);p+=4;} if(f&512){sz=u32(b,p);p+=4;} if(f&1024){sf=u32(b,p);p+=4;}
        if(f&2048){cto=version===1?i32(b,p):u32(b,p);p+=4;}
        if(p>trun.end||dd<=0||sz<=0) fail('invalid-mp4-sample');
        const local=cursor-mdatOffset; if(local<payload||local+sz>mdat.length) fail('mp4-sample-outside-mdat');
        samples.push({start:(dts+cto)/this.scale,end:(dts+cto+dd)/this.scale,dts:dts/this.scale,key:!(sf&0x10000),data:mdat.slice(local,local+sz)});
        cursor+=sz;dts+=dd;
      }
    }
    return samples;
  }
}
