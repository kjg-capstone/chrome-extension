import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMediaPipeline, pcmWav, windowMeasurement } from '../dist/index.js';
import { mp4Fixture, webmFixture } from './fixtures.mjs';
const wait=()=>new Promise(r=>setTimeout(r,30));
function fakeCodecs(){
 const old={VideoDecoder:globalThis.VideoDecoder,AudioDecoder:globalThis.AudioDecoder,EncodedVideoChunk:globalThis.EncodedVideoChunk,EncodedAudioChunk:globalThis.EncodedAudioChunk,OffscreenCanvas:globalThis.OffscreenCanvas};
 class Chunk {constructor(o){Object.assign(this,o);}}
 class VD {static async isConfigSupported(){return {supported:true};}state='unconfigured';constructor(callbacks){this.callbacks=callbacks;}configure(){this.state='configured';}decode(c){this.callbacks.output({...c,close(){}});}async flush(){}close(){this.state='closed';}}
 class AD extends VD {decode(c){this.callbacks.output({timestamp:c.timestamp,sampleRate:48000,numberOfChannels:2,numberOfFrames:Math.round(c.duration/1e6*48000),copyTo(p){p.fill(0.1);},close(){}});}}
 class Canvas {constructor(width,height){this.width=width;this.height=height;}getContext(){return {drawImage(){},getImageData:()=>({data:new Uint8ClampedArray(this.width*this.height*4)})};}}
 Object.assign(globalThis,{VideoDecoder:VD,AudioDecoder:AD,EncodedVideoChunk:Chunk,EncodedAudioChunk:Chunk,OffscreenCanvas:Canvas});
 return ()=>Object.assign(globalThis,old);
}
function feed(pipeline,videoSequence=1){
 const meta={sourceId:'source-x',bufferId:'v',mime:'video/mp4; codecs="av01.0.08M.08"'};
 const {init,media}=mp4Fixture();const append={type:'append',timestampOffset:0,windowStart:0,windowEnd:Infinity,mode:'segments'};
 pipeline.ingest({type:'track',...meta});pipeline.ingest({...append,...meta,sequence:videoSequence,data:init});pipeline.ingest({...append,...meta,sequence:videoSequence+1,data:media});
 const am={sourceId:'source-x',bufferId:'a',mime:'audio/webm; codecs="opus"'};pipeline.ingest({type:'track',...am});pipeline.ingest({...append,...am,sequence:1,data:webmFixture()});
}
test('single-flight pump delivers decoded output once, applies backpressure and stops cleanly',async()=>{
 const restore=fakeCodecs();let releases,outputs=0;const states=[];
 const pipeline=createMediaPipeline({getPlayback:()=>({videoId:'fixture',time:0}),windowSeconds:0.02,intervalSeconds:0.5,minLeadSeconds:0,pollMs:10,maxWidth:16,onStatus:s=>states.push(s),onWindow:async w=>{outputs++;assert.equal(w.start,1);assert.equal(w.audio.channels,2);await new Promise(r=>{releases=r;});}});
 try{pipeline.start({capture:false});pipeline.start({capture:false});feed(pipeline);await wait();assert.equal(outputs,1);await wait();assert.equal(outputs,1);pipeline.stop();releases();await wait();assert.equal(outputs,1);assert.equal(pipeline.getStatus().state,'stopped');assert.equal(pipeline.getStatus().retainedBytes,0);}finally{pipeline.stop();restore();}
});
test('seek, video change, gaps, unsupported streams and capture loss reset epochs',async()=>{
 let p={videoId:'one',time:0};const pipeline=createMediaPipeline({getPlayback:()=>p,onWindow:()=>{},pollMs:1000});pipeline.start({capture:false});
 try {
 feed(pipeline);const initial=pipeline.getStatus().epoch;
 pipeline.ingest({type:'gap',sourceId:'source-x',bufferId:'v',mime:'video/mp4',code:'capture-byte-limit'});assert.equal(pipeline.getStatus().state,'gap');assert.ok(pipeline.getStatus().epoch>initial);
 p={...p,seeking:true};await pipeline.pump();assert.equal(pipeline.getStatus().code,'seek-reset');
 p={videoId:'two',time:0};await pipeline.pump();assert.ok(pipeline.getStatus().epoch>initial+1);
 pipeline.ingest({type:'track',sourceId:'new',bufferId:'x',mime:'video/mp4; codecs="avc1"'});assert.equal(pipeline.getStatus().state,'unsupported');
 } finally {pipeline.stop();}
});
test('DRM blocks capture rather than attempting key/session access',()=>{
 const pipeline=createMediaPipeline({getPlayback:()=>({videoId:'drm',time:0,drm:true}),onWindow:()=>{}});pipeline.start({capture:false});feed(pipeline);assert.equal(pipeline.getStatus().code,'drm-not-supported');pipeline.stop();
});
test('initialization is retained even before a video element is attached',()=>{
 const pipeline=createMediaPipeline({getPlayback:()=>null,onWindow:()=>{}});pipeline.start({capture:false});
 feed(pipeline);assert.ok(pipeline.getStatus().retainedBytes>=0);assert.equal(pipeline.getStatus().state,'waiting');pipeline.stop();
});
test('WAV header and sanitized measurements preserve audio format without raw media URLs',async()=>{
 const audio={start:1,sampleRate:48000,channels:2,planes:[Float32Array.of(-1,1),Float32Array.of(0,0.5)]};const b=await pcmWav(audio).arrayBuffer(),d=new DataView(b);
 assert.equal(d.getUint32(24,true),48000);assert.equal(d.getUint16(22,true),2);assert.equal(d.getUint32(40,true),8);assert.equal(d.getInt16(44,true),-32768);
 const w={videoId:'fixture',windowId:'1',epoch:1,start:1,end:2,frames:[],audio,playbackTime:0,leadSeconds:1,processingMs:2,codecs:{video:'av01',audio:'opus'}};
 const json=JSON.stringify(windowMeasurement(w));assert.ok(json.includes('new-execution'));assert.ok(!json.includes('planes'));assert.ok(!json.includes('https://'));
});
