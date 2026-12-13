const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4517/');
  const nav=page.getByRole('navigation',{name:'Main navigation'});
  await nav.waitFor();
  await page.getByText('Your publishing command center',{exact:true}).waitFor();
  await page.getByRole('heading',{name:'Instagram',exact:true}).waitFor();
  const buttons=nav.getByRole('button'),labels=await buttons.allTextContents();
  assert.equal(labels.length,21);
  fs.mkdirSync('ui-evidence',{recursive:true});
  await page.screenshot({path:'ui-evidence/desktop-overview.png',fullPage:true});
  for(const label of labels){
   await nav.getByRole('button',{name:label,exact:true}).click();
   await page.locator('.os-page-head h2').filter({hasText:label}).waitFor();
   assert.equal(await nav.locator('[aria-current=page]').textContent(),label);
   await page.waitForTimeout(150);
  }
  await nav.getByRole('button',{name:'Platform analysis',exact:true}).click();
  const select=page.getByRole('combobox',{name:'Choose platform'});
  await select.locator('option[value=instagram]').waitFor({state:'attached'});
  await select.selectOption('instagram');
  assert.equal(await page.locator('.os-grid article').count(),1);
  assert.equal(await page.locator('.os-grid article h3').textContent(),'Instagram');
  await page.screenshot({path:'ui-evidence/platform-analysis.png',fullPage:true});
  await nav.getByRole('button',{name:'Connections',exact:true}).click();
  await page.getByRole('heading',{name:'Social accounts · Postiz Lite'}).waitFor();
  await page.screenshot({path:'ui-evidence/connections.png',fullPage:true});
  await nav.getByRole('button',{name:'WhatsApp',exact:true}).click();
  await page.getByRole('heading',{name:'Second WhatsApp',exact:true}).waitFor();
  await page.getByRole('combobox',{name:'Receiving WhatsApp account'}).selectOption('content-os-2');
  await page.getByRole('textbox',{name:'Rule contact'}).fill('10000000001');
  await page.getByRole('button',{name:/Exact match/}).click();
  await page.getByRole('textbox',{name:'Exact incoming message'}).fill('hello');
  await page.getByRole('button',{name:/Reply preview/}).click();
  await page.getByRole('textbox',{name:'Reply text'}).fill('Synthetic second account response');
  await page.getByRole('button',{name:'Save workflow',exact:true}).click();
  await page.getByText('Saved locally. No message sent.',{exact:true}).waitFor();
  await page.getByRole('textbox',{name:'Sample incoming text'}).fill('HELLO');
  await page.getByRole('button',{name:'Run saved rule test'}).click();
  await page.getByText('Simulation matched · would reply: Synthetic second account response',{exact:true}).waitFor();
  await page.screenshot({path:'ui-evidence/whatsapp-workflow.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await nav.getByRole('button',{name:'Overview',exact:true}).click();
  await page.getByRole('heading',{name:'Instagram',exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Mobile page overflows horizontally');
  await page.screenshot({path:'ui-evidence/mobile-overview.png',fullPage:true});
  await page.getByRole('button',{name:'Dark',exact:true}).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  await page.screenshot({path:'ui-evidence/mobile-dark.png',fullPage:true});
  assert.deepEqual(errors,[]);
  console.log('PASS: 21 navigation routes, platform filter, connection page, mobile width, dark theme, no uncaught browser errors');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
