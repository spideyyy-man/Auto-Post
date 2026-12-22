// Deterministic editorial rules only: no AI inference and no engagement prediction.
const fail=message=>{throw Object.assign(Error(message),{status:400,code:400})};
const tones=['plain','formal','friendly','bold'];
const limits={LinkedIn:3000,'LinkedIn Page':3000,X:280,Threads:500,Instagram:2200,'Instagram Standalone':2200,Bluesky:300,Mastodon:500};
const limitFor=p=>Object.hasOwn(limits,p)?limits[p]:null;
const wordSegmenter=new Intl.Segmenter(undefined,{granularity:'word'});
const sentenceSegmenter=new Intl.Segmenter(undefined,{granularity:'sentence'});
const wordsOf=text=>Array.from(wordSegmenter.segment(text)).filter(s=>s.isWordLike).map(s=>s.segment);
const segmentsOf=text=>Array.from(sentenceSegmenter.segment(text),s=>s.segment);
const sentencesOf=text=>segmentsOf(text).map(s=>s.trim()).filter(s=>wordsOf(s).length);
const length=text=>[...text].length;
const tagsOf=text=>text.match(/(?<![\p{L}\p{N}_\/])#[\p{L}\p{M}\p{N}_]+/gu)||[];
const textOf=value=>typeof value==='string'?value:fail('Text must be a string');

const voiceKeys=['name','tone','avoid','prefer','maxSentenceWords','maxHashtags'];
export function validateVoice(v){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!voiceKeys.includes(k)))fail('Invalid voice profile');
 const phrase=(x,max)=>{
  if(typeof x!=='string'||!x.trim()||x.trim().length>max||/\p{Cc}/u.test(x))fail('Voice names and phrases must be short plain text');
  return x.trim();
 };
 const list=x=>Array.isArray(x)&&x.length<=30?x.map(p=>phrase(p,40)):fail('Use up to 30 words or phrases');
 const count=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max?x:fail('Voice limit out of range');
 if(!tones.includes(v.tone))fail('Choose a valid tone');
 return {name:phrase(v.name,60),tone:v.tone,avoid:list(v.avoid),prefer:list(v.prefer),maxSentenceWords:count(v.maxSentenceWords,10,60),maxHashtags:count(v.maxHashtags,0,30)};
}

// shortcut: vowel-group syllable estimate for English; use a dictionary if precision matters.
const syllables=word=>Math.max(1,(word.toLowerCase().replace(/(?<=[^aeiouyl])e$/,'').match(/[aeiouy]+/g)||[]).length);
export function analyzeReadability(text){
 const clean=textOf(text).replace(/https?:\/\/\S+/gi,' ');
 const counts=sentencesOf(clean).map(s=>wordsOf(s).length);
 const all=wordsOf(clean),words=all.length,sentences=counts.length;
 const letters=clean.match(/\p{L}/gu)||[];
 const latin=letters.length>0&&letters.filter(c=>/[a-z]/i.test(c)).length/letters.length>=0.9;
 const average=sentences?words/sentences:0;
 const ease=latin&&sentences?206.835-1.015*average-84.6*all.reduce((n,w)=>n+syllables(w),0)/words:null;
 return {words,sentences,averageSentenceWords:Math.round(average*10)/10,longSentences:counts.filter(n=>n>25).length,
  readingEase:ease===null?null:Math.round(Math.min(100,Math.max(0,ease))),
  note:ease===null?'Reading ease is not calculated for this script or an empty draft.':'Flesch reading ease is a rough estimate that assumes English text.'};
}

function contains(text,phrase){
 const escaped=phrase.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
 // Scripts written without spaces have no usable word boundary.
 const unspaced=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(phrase);
 const edge='[\\p{L}\\p{M}\\p{N}_]';
 return new RegExp(unspaced?escaped:'(?<!'+edge+')'+escaped+'(?!'+edge+')','iu').test(text);
}

export function checkVoice(text,voice){
 const v=validateVoice(voice),value=textOf(text);
 const checks=[];
 const add=(label,review,note)=>checks.push({label,status:review?'review':'info',note});
 const avoided=v.avoid.filter(p=>contains(value,p)),missing=v.prefer.filter(p=>!contains(value,p));
 const long=sentencesOf(value).filter(s=>wordsOf(s).length>v.maxSentenceWords).length;
 const tags=tagsOf(value).length;
 add('Avoided phrases',avoided.length>0,avoided.length?'Found: '+avoided.join(', '):'No avoided phrases found.');
 add('Preferred phrases',false,missing.length?'Not used (optional): '+missing.join(', '):'No preferred phrases are missing.');
 add('Sentence length',long>0,long+' sentence(s) exceed '+v.maxSentenceWords+' words.');
 add('Hashtags',tags>v.maxHashtags,tags+' used; the profile allows '+v.maxHashtags+'.');
 add('Tone',false,'Tone is not checked automatically. Reread for a '+v.tone+' voice.');
 return checks;
}

export function scoreDraft(input,voice){
 const {platform='general',format='text',goal='inform'}=input||{};
 const text=textOf(input?.text).trim();
 const profile=voice===undefined||voice===null?null:validateVoice(voice);
 const factors=[];
 const add=(id,label,points,max,note)=>factors.push({id,label,points:text?points:0,max,note:text?note:'Add draft text to check this.'});
 const read=analyzeReadability(text),sentences=sentencesOf(text);
 const opening=wordsOf(sentences[0]||'').length;
 add('opening','Opening',opening>=3&&opening<=20?20:opening?10:0,20,'The first sentence has '+opening+' words; 3 to 20 earns full points.');
 const readMax=profile?20:25;
 add('readability','Sentence length',read.averageSentenceWords<=20?readMax:read.averageSentenceWords<=25?15:8,readMax,'Average of '+read.averageSentenceWords+' words per sentence; 20 or fewer earns full points.');
 const paragraphs=text.split(/\n\s*\n/).filter(x=>x.trim()).length;
 const block=read.words>80&&paragraphs<2;
 add('structure','Structure',block?5:15,15,block?'More than 80 words in one paragraph; consider a break.':'Paragraph breaks suit the draft length.');
 const signals={
  engage:[/[?？؟]/u.test(text),'a question'],
  announce:[/\p{N}|\b(today|tomorrow|now|soon|join|register|read|visit|available|launch\w*)\b/iu.test(text),'a date or next step (English keywords or a number)'],
  educate:[sentences.length>=2,'at least two sentences of explanation'],
  inform:[sentences.length>=2,'at least two sentences of context']
 };
 const [met,wanted]=Object.hasOwn(signals,goal)?signals[goal]:signals.inform;
 const goalMax=profile?10:20;
 add('goal','Goal signal',met?goalMax:goalMax/2,goalMax,(met?'Found ':'Did not find ')+wanted+'.');
 const tags=tagsOf(text),repeated=new Set(tags.map(t=>t.toLowerCase())).size<tags.length;
 add('hashtags','Hashtags',repeated||tags.length>5?5:10,10,repeated?'Remove repeated hashtags.':tags.length+' hashtag(s); more than 5 loses points.');
 const limit=limitFor(platform),over=limit!==null&&length(text)>limit,noLink=format==='link'&&!/https?:\/\/\S+/i.test(text);
 add('platform','Platform fit',over?0:noLink?5:10,10,over?'Over the '+limit+' character limit; verify the current limit.':noLink?'Link format selected but no link is in the text.':limit===null?'No character limit is checked for this platform.':'Within the '+limit+' character limit; verify the current limit.');
 if(profile){
  const flagged=checkVoice(text,profile).filter(c=>c.status==='review').map(c=>c.label);
  add('voice','Brand voice',Math.max(0,15-5*flagged.length),15,flagged.length?'Review: '+flagged.join(', ')+'.':'No rule-based voice issues found.');
 }
 return {score:factors.reduce((n,f)=>n+f.points,0),label:'Editorial checklist score',factors};
}

export function suggestHooks(text){
 const sentences=sentencesOf(textOf(text)).filter(s=>!/^(\s*#\S+)+\s*$/.test(s));
 if(!sentences.length)return [];
 const out=[];
 const add=(type,value,why)=>{if(value&&out.length<4&&!out.some(h=>h.text===value))out.push({type,text:value,why})};
 const rest=sentences.slice(1),size=s=>wordsOf(s).length;
 add('question',rest.find(s=>/[?？؟]$/u.test(s)),'Opens with a question you already ask.');
 add('number',rest.find(s=>/\p{N}/u.test(s)),'Leads with a figure from your draft; verify it before sharing.');
 add('direct',rest.filter(s=>size(s)>=4&&size(s)<=12).sort((a,b)=>size(a)-size(b))[0],'Moves a short sentence of yours to the front.');
 const first=sentences[0],parts=Array.from(wordSegmenter.segment(first)).filter(s=>s.isWordLike);
 const cut=parts.length>10?first.slice(0,parts[9].index+parts[9].segment.length)+'…':first.replace(/[.。]$/,'');
 add('headline',cut,parts.length>10?'The first ten words of your opening, as a headline.':'Your opening sentence, as a headline.');
 add('closing',rest.at(-1),'Tries your closing line as the opening.');
 return out;
}

function fit(text,limit){
 let draft='';
 for(const segment of segmentsOf(text)){
  if(length((draft+segment).trimEnd())>limit)break;
  draft+=segment;
 }
 if(draft.trim())return {draft:draft.trimEnd(),midSentence:false};
 const chars=[...text],head=chars.slice(0,limit).join('');
 const atWord=/\s/.test(chars[limit])?head:head.replace(/\s+\S*$/,'');
 return {draft:(atWord.trim()?atWord:head).trimEnd(),midSentence:true};
}
export function repurpose(text,platforms){
 const value=textOf(text).trim();
 if(!Array.isArray(platforms)||platforms.some(p=>typeof p!=='string'))fail('Choose platforms');
 return platforms.map(platform=>{
  const limit=limitFor(platform);
  if(limit===null)return {platform,draft:value,limit,truncated:false,notes:['No character limit applied; check the platform rules.']};
  const notes=['Verify the current character limit before using this draft.'];
  if(length(value)<=limit)return {platform,draft:value,limit,truncated:false,notes};
  const {draft,midSentence}=fit(value,limit);
  notes.push((length(value)-length(draft))+' characters were left out; check that the meaning is intact.');
  if(midSentence)notes.push('The first sentence is too long, so it was cut mid-sentence.');
  return {platform,draft,limit,truncated:true,notes};
 });
}

export function compareDrafts(a,b){
 const [x,y]=[a,b].map(t=>textOf(t).normalize('NFKC').toLowerCase());
 const [wx,wy]=[x,y].map(wordsOf);
 let similarity=0;
 const size=Math.min(3,wx.length,wy.length);
 if(size){
  const shingles=w=>new Set(w.slice(size-1).map((_,i)=>w.slice(i,i+size).join(' ')));
  const sx=shingles(wx),sy=shingles(wy),shared=[...sx].filter(s=>sy.has(s)).length;
  similarity=shared/(sx.size+sy.size-shared);
 }else if(x.trim()&&x.trim()===y.trim())similarity=1;
 similarity=Math.round(similarity*1000)/1000;
 return {similarity,label:similarity>=0.8?'near-duplicate':similarity>=0.4?'similar':'distinct'};
}
