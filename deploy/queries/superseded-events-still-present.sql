-- How many superseded status events are still present in status_events?
-- Sync merges drop superseded events, so any overlap is a consistency problem.
SELECT
  s.reason,
  count(*) AS superseded_events,
  count(e.id) AS still_in_status_events
FROM superseded_status_events s
LEFT JOIN status_events e
  ON e.job_id = s.job_id AND e.status = s.status AND e.at = s.at
GROUP BY s.reason
ORDER BY s.reason;
