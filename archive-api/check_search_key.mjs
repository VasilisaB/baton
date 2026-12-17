// Read-only account preflight. Never print the credential or raw API response.
const raw=process.env.OPENROUTER_SEARCH_KEY||'',key=raw.trim();
if(!/^sk-or-v1-[A-Za-z0-9_-]{20,220}$/.test(key))throw Error('Search key is missing or malformed.');
const response=await fetch('https://openrouter.ai/api/v1/key',{headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(15000)});
if(!response.ok)throw Error('OpenRouter key preflight returned HTTP '+response.status);
const info=(await response.json()).data;
const valid=info?.limit!==null&&Number(info?.limit)>0&&Number(info.limit)<=0.10&&!info.limit_reset&&!info.is_management_key&&Number(info.limit_remaining)>0;
console.log(JSON.stringify({keyPreflightPassed:valid,trimmedWhitespace:raw!==key,limit:info?.limit,reset:info?.limit_reset??null,managementKey:!!info?.is_management_key,hasCreditRemaining:Number(info?.limit_remaining)>0}));
if(!valid)throw Error('Search key must have credit remaining, a positive total limit at most $0.10, no reset, and no management access.');
