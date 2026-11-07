import { chromium } from 'playwright';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const id=process.env.YOUTUBE_VIDEO_ID??'Y-rmzh0PI3c';
if(!/^[A-Za-z0-9_-]{11}$/.test(id))throw Error('invalid-video-id');
const out=resolve('artifacts/new-youtube');await mkdir(out,{recursive:true});
let browser,page;
try{
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
 page=await browser.newPage();
 const bundle=await readFile('examples/mv3/generated/main.js','utf8');
 // This validates MAIN document_start behavior, not installation of an MV3 extension.
 await page.addInitScript({content:bundle});
 await page.goto(`https://www.youtube.com/watch?v=${id}`,{waitUntil:'domcontentloaded',timeout:30000});
 const reject=page.getByRole('button',{name:/Reject all|모두 거부/i}).first();if(await reject.count())await reject.click();
 await page.waitForSelector('video',{timeout:20000});
 await page.evaluate(()=>{const v=document.querySelector('video');v.muted=true;void v.play().catch(()=>{});window.youtubeWindows=[];window.addEventListener('kjg-media-window',e=>{window.youtubeLatest=e.detail;window.youtubeWindows.push({start:e.detail.start,end:e.detail.end,lead:e.detail.leadSeconds,frames:e.detail.frames.length});if(window.youtubeWindows.length>50)window.youtubeWindows.shift();});});
 await page.waitForFunction(()=>window.youtubeWindows.length>=3,{},{timeout:60000});
 // Bundle exposes the module-free export action; collect browser downloads only on explicit export.
 const names=[];page.on('download',async download=>{const name=download.suggestedFilename();if(/^[\w.-]+\.(png|wav|json)$/.test(name)){await download.saveAs(resolve(out,name));names.push(name);}});
 await page.evaluate(()=>window.mediaPipelineExample.exportLast());
 await page.waitForTimeout(1500);
 const result=await page.evaluate(()=>({ua:navigator.userAgent,stats:window.mediaPipelineExample.stats(),windows:window.youtubeWindows,playbackTime:document.querySelector('video').currentTime,drm:!!document.querySelector('video').mediaKeys}));
 await page.evaluate(()=>window.mediaPipelineExample.stop());
 await writeFile(resolve(out,'run.json'),JSON.stringify({runType:'new-youtube-main-injection',videoId:id,checkedAt:new Date().toISOString(),...result,files:names},null,2));
 console.log(JSON.stringify({kind:'new-youtube-main-injection',windows:result.windows.length,last:result.stats.last,files:names}));
}catch(error){
 const diagnostics=page?await page.evaluate(()=>({stats:window.mediaPipelineExample?.stats(),hasVideo:!!document.querySelector('video'),drm:!!document.querySelector('video')?.mediaKeys,playbackTime:document.querySelector('video')?.currentTime,videoError:document.querySelector('video')?.error?.code})).catch(()=>({})):{};
 await writeFile(resolve(out,'failed-run.json'),JSON.stringify({runType:'new-youtube-main-injection-failed',videoId:id,checkedAt:new Date().toISOString(),errorType:error?.name??'error',...diagnostics},null,2));
 console.log(JSON.stringify({kind:'new-youtube-main-injection-failed',errorType:error?.name,...diagnostics}));process.exitCode=1;
}finally{await browser?.close();}
