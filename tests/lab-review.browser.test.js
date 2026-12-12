// 記録を変更しない呼び出し、過去メダル、共通条件のA/B比較を外部通信なしで検証。
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'..'),OUT=path.resolve(process.env.LAB_REVIEW_ARTIFACT_DIR||path.join(ROOT,'work/local-build-review'));
const server=http.createServer((req,res)=>{const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);const p=path.resolve(ROOT,'.'+(pathname==='/'?'/index.html':pathname));
 if(path.relative(ROOT,p).startsWith('..')||!fs.existsSync(p)){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type',({'.js':'application/javascript','.html':'text/html','.css':'text/css','.png':'image/png'})[path.extname(p)]||'application/octet-stream');fs.createReadStream(p).pipe(res);});
let browser,checks=0;const eq=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
(async()=>{try{
 const evaluate=new Function(fs.readFileSync(path.join(ROOT,'js/lab-core.js'),'utf8')+';return labEvaluateComponent;')();
 const row={coeff:100,stat:'特攻',fixed:100,hits:2},atk={特攻:600},def={特防:600};
 eq(evaluate(row,atk,def,9).value,700,'hand calculation: two 700 raw hits at 50 percent defense');
 eq(evaluate(row,atk,def,9,{items:[{name:'エナジーアンプ',grade:30}],activeEffects:['エナジーアンプ']}).value,846,'hand calculation: amplifier rounds each hit');
 eq(evaluate({...row,dmgType:'回復'},atk,def,9,{items:[{name:'おおきなねっこ',grade:30}]}).value,1680,'healing uses root and no defense reduction');
 eq(evaluate({...row,coeff:0,fixed:0},atk,def,9).value,0,'zero damage stays zero');
 fs.mkdirSync(OUT,{recursive:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const executablePath=process.env.BROWSER_EXECUTABLE;
 browser=await chromium.launch(executablePath?{executablePath,headless:true}:{channel:'msedge',headless:true});
 const context=await browser.newContext({viewport:{width:1100,height:900},serviceWorkers:'block'});
 let externalWrites=0;await context.route('**/*',r=>{if(r.request().url().startsWith(origin))return r.continue();if(['POST','PUT','PATCH','DELETE'].includes(r.request().method()))externalWrites++;return r.fulfill({status:200,body:'',contentType:'application/javascript'});});
 await context.addInitScript(()=>{
   localStorage.setItem('guestMode','1');localStorage.setItem('guestHideRegPrompt','1');
   localStorage.setItem('lastSeriesId','review-fixture');
   localStorage.setItem('guest_series',JSON.stringify([{id:'review-fixture',name:'画面確認用サンプル',created_at:'2026-10-15T00:00:00Z'}]));
   const medal={label:'試合時点のセット',slots:['ピジョン',...Array(9).fill(null)],rarities:Array(10).fill('gold')};
   const r={id:'r1',result:'win',match_type:'solo',pokemon:'ピカチュウ',skill1:'エレキボール',skill2:'ボルテッカー',items:'こだわりメガネ,すりぬけスプーン,きょうめいガード',battle_item:'だっしゅつボタン',medal_set:medal,created_at:'2026-10-14T13:00:00Z',series_id:'review-fixture'};
   localStorage.setItem('guest_battles_review-fixture',JSON.stringify([
     {...r,kills:10,assists:0,dmg_dealt:1000,dmg_taken:500,heal:10,goals:2},
     {...r,id:'r2',result:'loss',match_type:'duo',items:r.items.split(',').reverse().join(','),created_at:'2026-10-13T13:00:00Z',kills:0,dmg_dealt:3001,dmg_taken:1000,goals:5},
     {...r,id:'excluded',result:'loss',kills:99,dmg_dealt:999999,exclude_from_avg_stats:true},
     {...r,id:'r3',items:'ものしりメガネ,すりぬけスプーン,きょうめいガード',medal_set:{...medal,label:'同名でも中身違い',slots:['ポッポ',...Array(9).fill(null)]},kills:7,exclude_from_avg_stats:true},
     {...r,id:'missing',skill1:null,skill2:null,items:null,medal_set:null},
     {...r,id:'unsupported',pokemon:'未収録のポケモン',skill1:'だいもんじ',skill2:'フレアドライブ'}
   ]));
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin);
 await page.waitForFunction(()=>typeof LabReview!=='undefined'&&battles.length===6);
 const original=await page.evaluate(()=>localStorage.getItem('guest_battles_review-fixture'));
 await page.locator('[data-record-id="r1"]').click();
 await page.waitForFunction(()=>document.getElementById('dcAtkPoke').value==='ピカチュウ');
 eq(await page.locator('#dcAtkItem1').inputValue(),'こだわりメガネ','import items');
 eq(await page.locator('#dcSkill1Sel').inputValue(),'エレキボール','import first move');
 eq(await page.locator('#dcSkill2Sel').inputValue(),'ボルテッカー','import second move');
 eq(await page.locator('#dcAtkMedal').inputValue(),'record','record snapshot option');
 eq(await page.locator('#dcDefPoke').inputValue(),'','no assumed defender');
 eq(await page.locator('#dcResultCard').isVisible(),false,'no stale result after import');
 eq((await page.locator('#lrRecordNotice').innerText()).includes('仮設定 G30'),true,'initial grade marked assumption');
 await page.selectOption('#dcDefPoke','カメックス');await page.locator('#labDmgCalcPanel button',{hasText:'計算する',exact:true}).click();
 const statsBefore=await page.evaluate(()=>({...dcAtkStats}));
 eq(await page.evaluate(()=>dcAtkStats.HP-computeStats({poke:'ピカチュウ',lv:9,items:labReadItems('dcAtk')},LAB_STATS_DEPS).HP),50,'historical gold Pidgeotto actually adds 50 HP');
 await page.evaluate(()=>{labMedalPresets[0]={slots:Array(10).fill('ポッポ'),rarities:Array(10).fill('gold'),name:'変更したプリセット'};dcRefreshMedalSelect();calcDmgCalcMain(false);});
 eq(await page.evaluate(()=>({...dcAtkStats})),statsBefore,'historical snapshot ignores preset overwrite');
 await page.locator('#lrComparison button',{hasText:'現在の構成をAにする'}).click();
 eq(await page.locator('#lrClearA').isVisible(),true,'clear-A button visible after capturing A');
 let comparison=await page.evaluate(()=>{const r=LabReview.compareRows(LabReview.captureEquipment(),LabReview.captureEquipment());return r.rows.map(x=>[x.a.value,x.b.value]);});
 eq(comparison.every(([a,b])=>a===b),true,'identical setups have zero delta');
 await page.selectOption('#dcAtkItem1','ものしりメガネ');
 eq((await page.locator('#lrComparisonLabel').innerText()).includes('こだわりメガネ'),true,'A equipment stays fixed');
 eq((await page.locator('#lrComparisonOutput').innerText()).includes('ものしりメガネ'),true,'B displays changed item');
 // B列は既存の単独計算と、全数値成分で同一であることを確認する。
 eq(await page.evaluate(()=>{
   const rows=LabReview.compareRows(LabReview.captureEquipment(),LabReview.captureEquipment()).rows;
   return rows.every(x=>{const wrap=document.createElement('div');wrap.innerHTML=_dcDmgHtml(x.row,dcAtkStats,dcDefStats,Number(document.getElementById('dcAtkLv').value),dcGetSpDefPenPct(labReadItems('dcAtk')));return wrap.textContent.includes(x.b.actPerHit.toLocaleString());});
 }),true,'B matches standalone output for every component');
 const aAt9=await page.locator('#lrComparisonOutput tbody tr').first().locator('td').first().innerText();
 await page.locator('#dcAtkLv').fill('13');await page.locator('#dcAtkLv').dispatchEvent('input');
 const aAt13=await page.locator('#lrComparisonOutput tbody tr').first().locator('td').first().innerText();
 eq(aAt13!==aAt9,true,'changing common level recalculates A');
 await page.selectOption('#dcDefPoke','カビゴン');
 eq((await page.locator('#lrComparisonOutput .lr-common').innerText()).includes('カビゴン'),true,'changing common defender recalculates');
 await page.selectOption('#dcAtkItem1','こだわりメガネ');
 await page.locator('#dcAtkEffects input[data-proc][value="こだわりメガネ"]').check();
 await page.locator('#lrComparison button',{hasText:'現在の構成をAにする'}).click();
 await page.selectOption('#dcAtkItem1','ものしりメガネ');
 eq((await page.locator('#lrComparisonOutput').innerText()).includes('発動1回分'),true,'proc comparison separated');
 eq((await page.locator('#lrComparisonOutput').innerText()).includes('対象なし／OFF'),true,'missing proc is not invented');
 await page.locator('#lrComparison').screenshot({path:path.join(OUT,'comparison-desktop.png')});
 await page.setViewportSize({width:390,height:844});await page.locator('#lrComparison').screenshot({path:path.join(OUT,'comparison-mobile.png')});
 eq(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'comparison mobile no body overflow');
 await page.locator('#lrRecordNotice button').click();await page.waitForFunction(()=>document.getElementById('trackerPage').style.display==='block');
 eq(await page.evaluate(()=>localStorage.getItem('guest_battles_review-fixture')),original,'source records unchanged');
 await page.locator('[data-record-id="missing"]').click();
 await page.waitForFunction(()=>document.getElementById('dcAtkItem1').value==='');
 eq(await page.locator('#lrClearA').isVisible(),false,'opening another record hides clear-A button');
 eq(await page.locator('#dcDefPoke').inputValue(),'','previous defender reset');
 eq(await page.locator('#dcAtkMedal').inputValue(),'','previous medal snapshot cleared');
 eq(await page.locator('#dcSkill1Sel').inputValue(),'','missing move not filled from last record');
 eq((await page.locator('#lrRecordNotice').innerText()).includes('未記録'),true,'missing inputs explicit');
 await page.evaluate(()=>LabReview.openHub('ピカチュウ'));
 await page.waitForFunction(()=>document.getElementById('pokeHubHeader').textContent.includes('ピカチュウ'));
 await page.locator('[data-hub-tab="builds"]').click();
 eq(await page.locator('#pokeHubBuilds .lr-build').count(),3,'groups count includes unknown separately');
 const buildCards=page.locator('#pokeHubBuilds .lr-build');
 const firstBuild=buildCards.first();
 eq(await firstBuild.locator('.lr-sample').innerText(),'3試合','item order normalized');
 eq((await firstBuild.innerText()).includes('1勝 2敗'),true,'excluded stats still count toward wins and losses');
 const averages=card=>card.locator('.lr-build-averages dd').allTextContents();
 eq(await firstBuild.locator('.lr-build-averages dt').allTextContents(),['KO','アシスト','与ダメ','被ダメ','回復','ゴール'],'all six averages are labeled');
 eq(await averages(firstBuild),['5.0','0.0','2,001','750','10','3.5'],'averages use recorded values only, retain zeroes and skip excluded matches');
 eq((await firstBuild.locator('.lr-build-averages').innerText()).includes('対象 2試合'),true,'the number of matches used for the averages is visible');
 eq((await buildCards.filter({hasText:'ものしりメガネ'}).locator('.lr-build-averages').innerText()).includes('平均対象の記録がありません'),true,'separate build has only excluded stats');
 eq((await buildCards.filter({hasText:'わざ1：未記録'}).locator('.lr-build-averages').innerText()).includes('スタッツの記録がありません'),true,'unrecorded stats do not become zeroes');
 await page.locator('.detail-mode-tabs').getByText('デュオ/トリオ',{exact:true}).click();
 eq(await buildCards.count(),1,'selecting a match type filters the builds');
 eq(await averages(firstBuild),['0.0','—','3,001','1,000','—','5.0'],'match type filters averages, missing metrics stay blank');
 await page.locator('.detail-mode-tabs').getByText('全モード',{exact:true}).click();
 await page.locator('#pokeHubBuilds').screenshot({path:path.join(OUT,'hub-builds-mobile.png')});
 eq(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'hub mobile no body overflow');
 await page.setViewportSize({width:1100,height:900});await page.locator('#pokedetailPanel').screenshot({path:path.join(OUT,'hub-desktop.png')});
 await page.locator('#pokeHubBuilds .lr-build').first().getByRole('button',{name:'この構成で計算'}).click();
 await page.waitForFunction(()=>document.getElementById('lrRecordNotice').textContent.includes('構成 1'));
 await page.locator('#lrRecordNotice button').click();await page.waitForFunction(()=>!document.getElementById('pokeHubBuilds').hidden);
 eq(await page.locator('#detailPokeSelect').inputValue(),'ピカチュウ','hub return retains species and tab');
 await page.selectOption('#detailPokeSelect','フシギバナ');await page.locator('[data-hub-tab="data"]').click();
 eq(await page.locator('#pokeHubData .lr-tool').count(),3,'unplayed pokemon still has data tools');
 await page.locator('#pokeHubData .lr-tool').nth(1).click();
 eq(await page.locator('#labPokeSelect').inputValue(),'フシギバナ','hub stats navigation');
 await page.evaluate(()=>LabReview.openHub('フシギバナ'));await page.waitForFunction(()=>document.getElementById('detailPokeSelect').value==='フシギバナ');
 await page.locator('[data-hub-tab="data"]').click();await page.locator('#pokeHubData .lr-tool').first().click();
 eq(await page.evaluate(()=>ratioPokemon),'フシギバナ','hub ratios navigation');
 await page.evaluate(()=>LabReview.openRecord('unsupported'));await page.waitForFunction(()=>document.getElementById('lrRecordNotice').textContent.includes('未収録'));
 eq(await page.locator('#dcResultCard').isVisible(),false,'unsupported record no fabricated result');
 // 認証済み想定でも、既に読み込んだ記録を使い、DBへの書き込みを発生させない。
 await page.evaluate(()=>{localStorage.removeItem('guestMode');currentUser={id:'local-account-fixture'};});
 await page.evaluate(()=>LabReview.openRecord('r1'));
 eq(await page.evaluate(()=>isGuest()),false,'account-mode path used');
 eq(await page.locator('#dcAtkMedal').inputValue(),'record','account-mode restores snapshot');
 await page.selectOption('#dcDefPoke','カビゴン');await page.locator('#labDmgCalcPanel button',{hasText:'計算する',exact:true}).click();
 eq(await page.locator('#dcResultCard').isVisible(),true,'account-mode calculator works with loaded record');
 await page.evaluate(()=>LabReview.openPokemonTool('未収録のポケモン','calc'));
 eq(await page.locator('#dcResultCard').isVisible(),false,'unsupported stat navigation clears previous result');
 eq((await page.locator('#lrRecordNotice').innerText()).includes('未収録'),true,'unsupported stat navigation explains missing data');
 await page.evaluate(()=>LabReview.openRecord('r1'));await page.selectOption('#dcDefPoke','カビゴン');
 await page.locator('#labDmgCalcPanel button',{hasText:'計算する',exact:true}).click();
 await page.selectOption('#dcDefPoke','');
 eq(await page.locator('#dcResultCard').isVisible(),false,'missing defender clears stale results');
 await page.evaluate(()=>LabReview.clearSession());
 eq(await page.locator('#lrRecordNotice').isVisible(),false,'session switch hides record provenance');
 eq(await page.locator('#dcAtkMedal').inputValue(),'','session switch clears snapshot selection');
 eq(await page.locator('#lrComparisonLabel').innerText(),'Aは未設定','session switch clears baseline');
 eq(await page.evaluate(()=>allSeriesData.length),0,'session switch clears cached analysis records');
 eq(await page.evaluate(()=>localStorage.getItem('guest_battles_review-fixture')),original,'all navigation read only');
 eq(errors,[],'no page errors');eq(externalWrites,0,'no attempted external mutations');
 console.log('ALL PASS — '+checks+' local review checks; external writes: 0');
}catch(e){console.error(e);process.exitCode=1;}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}})();
