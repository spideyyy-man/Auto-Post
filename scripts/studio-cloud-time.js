// Pure helpers with no page access, so tests can load them. Times are stored as instants; the zone only changes how they are shown and read.
const wallFormats=new Map();
// The clock and calendar in a zone, in the form a datetime-local field uses.
function wallTime(ms,zone){
 let f=wallFormats.get(zone);
 if(!f)wallFormats.set(zone,f=new Intl.DateTimeFormat('en-CA',{timeZone:zone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}));
 const p=Object.fromEntries(f.formatToParts(ms).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
}
// The text to post on a platform: its own version, or the main text.
const textFor=(r,platform)=>(r?.variants&&Object.hasOwn(r.variants,platform||'')?r.variants[platform]:r?.text)??'';
// A time that happens twice (clocks go back) means the first; a skipped one (clocks go forward) moves on by the gap.
function instantOf(value,zone){
 const wall=Date.parse(value+'Z');if(!Number.isFinite(wall))return NaN;
 const offset=ms=>Date.parse(wallTime(ms,zone)+'Z')-ms;
 const before=offset(wall-86400000),after=offset(wall+86400000);
 const real=[wall-before,wall-after].filter(ms=>wallTime(ms,zone)===value.slice(0,16));
 return real.length?Math.min(...real):wall-before;
}

// Approved or planned posts not yet marked as posted, one entry per account.
function pendingPosts(state){
 return state.plans.filter(p=>['approved','planned'].includes(p.status)&&p.when!=='draft').flatMap(p=>p.targets.filter(t=>!t.posted&&(t.at??p.at))
  .map(t=>({key:p.id+'|'+t.account+'|'+(t.at??p.at),uid:p.id+'-'+t.account+'@content-os',account:t.account,reference:t.reference,at:t.at??p.at})));
}
// Those that have fallen due, or will within the lead time, and have not been announced.
const dueReminders=(state,seen,now,lead)=>pendingPosts(state).filter(x=>x.at-lead*60000<=now&&!seen.includes(x.key));
// An iCalendar (RFC 5545) file. Times are written in UTC, so the calendar shows them correctly in any zone.
function calendarFile(events,lead,stamp){
 const clean=s=>String(s).replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/[;,]/g,'\\$&');
 const utc=ms=>new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g,'');
 // Lines longer than 75 bytes continue on the next line after a space.
 const bytes=new TextEncoder(),fold=line=>{let out='',size=0;for(const ch of line){const n=bytes.encode(ch).length;if(size+n>75){out+='\r\n ';size=1}out+=ch;size+=n}return out};
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Content OS//EN','CALSCALE:GREGORIAN'];
 for(const e of events)lines.push('BEGIN:VEVENT','UID:'+e.uid,'DTSTAMP:'+utc(stamp),'DTSTART:'+utc(e.at),'DURATION:PT15M','SUMMARY:'+clean(e.title),'DESCRIPTION:'+clean(e.text),
  'BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:'+clean(e.title),'TRIGGER:-PT'+lead+'M','END:VALARM','END:VEVENT');
 lines.push('END:VCALENDAR');
 return lines.map(fold).join('\r\n')+'\r\n';
}
