-- Which applied status events are dated after the job's applied_at?
-- A job's applied event should not be later than the applied date stored on the job.
SELECT
  j.id,
  j.company,
  j.title,
  j.applied_at,
  e.id AS event_id,
  e.at AS applied_event_at,
  e.at - j.applied_at AS difference,
  j.deleted_at
FROM jobs j
JOIN status_events e ON e.job_id = j.id AND e.status = 'applied'
WHERE j.applied_at IS NOT NULL AND e.at > j.applied_at
ORDER BY e.at - j.applied_at DESC, j.id;
