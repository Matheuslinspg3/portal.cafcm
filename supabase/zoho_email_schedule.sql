-- The zoho_sender_oauth and zoho_delivery_reliability migrations install this job.
-- Check it without overwriting its retry policy or returning credentials.
select jobname, schedule, active, command like '%private.portal_zoho_email_due()%' as checks_due_jobs
from cron.job where jobname='cafcm-zoho-alert-email';
