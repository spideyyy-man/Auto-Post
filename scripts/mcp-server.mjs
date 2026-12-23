// MCP server over stdio for Claude Desktop or Claude Code. See docs/connect-claude.md.
// Talks only to the app running on this computer. Nothing but protocol messages may go to stdout.
import readline from 'node:readline';
import {createMcpHandler} from './mcp-tools.mjs';

const handle=createMcpHandler({base:'http://127.0.0.1:'+Number(process.env.COS_LOCAL_PORT||4600)});
const send=message=>process.stdout.write(JSON.stringify(message)+'\n');
readline.createInterface({input:process.stdin}).on('line',async line=>{
 let message;
 try{message=JSON.parse(line)}catch{return send({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}})}
 const reply=await handle(message??{});if(reply)send(reply);
});
