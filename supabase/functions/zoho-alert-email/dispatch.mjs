import {refreshToken,sendAlert} from './client.mjs';

export async function dispatchEmails(admin,config,fetcher=fetch){
  const {data:jobs,error}=await admin.rpc('portal_zoho_claim_emails',{p_sender:config.sender});
  if(error||!Array.isArray(jobs))return null;
  const summary={claimed:jobs.length,sent:0,failed:0,uncertain:0,queued:0};
  if(!jobs.length)return summary;

  // A failed refresh is safe to retry. No message has reached the send endpoint.
  let token;
  try{token=await refreshToken(config,fetcher);}catch{token=null;}
  await Promise.all(jobs.map(async job=>{
    const result=token?await sendAlert(config,token,job,fetcher):{retryAfter:0};
    const lease={p_job:job.job_id,p_lease:job.lease_token};
    try{
      if(typeof result==='object'){
        const retry=await admin.rpc('portal_zoho_retry_email',{...lease,p_wait_seconds:result.retryAfter});
        if(!retry.error && ['queued','failed'].includes(retry.data)){
          summary[retry.data]++;
          return;
        }
      }else{
        const done=await admin.rpc('portal_zoho_complete_email',{...lease,p_status:result});
        if(!done.error && done.data===true){
          summary[result]++;
          return;
        }
      }
    }catch{ /* Leave the lease for the scheduled recovery check. */ }
    summary.uncertain++;
  }));
  return summary;
}
