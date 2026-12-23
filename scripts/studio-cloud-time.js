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
