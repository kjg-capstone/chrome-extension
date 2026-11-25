export const concat=(...xs)=>new Uint8Array(Buffer.concat(xs.map(x=>Buffer.from(x))));
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n>>>0);return b;};
const box=(t,...xs)=>{const data=concat(...xs);return concat(u32(data.length+8),Buffer.from(t),data);};
export function mp4Fixture(){
 const tkhd=Buffer.alloc(20);tkhd.writeUInt32BE(7,12);
 const mdhd=Buffer.alloc(24);mdhd.writeUInt32BE(1000,12);
 const entry=Buffer.alloc(78);entry.writeUInt16BE(64,24);entry.writeUInt16BE(36,26);
 const trex=concat(u32(0),u32(7),u32(1),u32(500),u32(3),u32(0));
 const stsd=box('stsd',u32(0),u32(1),box('av01',entry,box('av1C',Uint8Array.of(0x81,0,0,0))));
 const mdia=box('mdia',box('mdhd',mdhd),box('minf',box('stbl',stsd)));
 const init=box('moov',box('trak',box('tkhd',tkhd),mdia),box('mvex',box('trex',trex)));
 const fragment=offset=>box('moof',box('traf',box('tfhd',u32(0x20000),u32(7)),box('tfdt',u32(0),u32(1000)),box('trun',u32(0x401),u32(2),u32(offset),u32(0),u32(0x10000))));
 const moof=fragment(fragment(0).length+8);return {init,media:concat(moof,box('mdat',Uint8Array.of(1,2,3,4,5,6)))};
}
const ebmlSize=n=>{if(n<127)return Uint8Array.of(128|n);return Uint8Array.of(0x40|(n>>8),n&255);};
const id=n=>{let hex=n.toString(16);if(hex.length%2)hex='0'+hex;return Buffer.from(hex,'hex');};
export const element=(n,data)=>concat(id(n),ebmlSize(data.length),data);
export function webmFixture(laced=false,padding=false){
 const opus=Buffer.alloc(19);opus.write('OpusHead');opus[8]=1;opus[9]=2;opus.writeUInt16LE(312,10);opus.writeUInt32LE(48000,12);
 const rate=Buffer.alloc(8);rate.writeDoubleBE(48000);
 const tracks=element(0x1654ae6b,element(0xae,concat(element(0xd7,Uint8Array.of(1)),element(0x83,Uint8Array.of(2)),element(0x86,Buffer.from('A_OPUS')),element(0x63a2,opus),element(0x56aa,Uint8Array.of(0x63,0x2e,0xa0)),element(0xe1,concat(element(0xb5,rate),element(0x9f,Uint8Array.of(2)))))));
 const block=t=>element(0xa3,Uint8Array.of(0x81,0,t,laced?2:0,0xf8,0));
 const last=padding?element(0xa0,concat(element(0xa1,Uint8Array.of(0x81,0,20,0,0xf8,0)),element(0x75a2,Uint8Array.of(0x0f,0x42,0x40)))):block(20);
 const cluster=element(0x1f43b675,concat(element(0xe7,Uint8Array.of(3,232)),block(0),last));
 return concat(element(0x1a45dfa3,new Uint8Array()),id(0x18538067),Uint8Array.of(0xff),tracks,cluster);
}
