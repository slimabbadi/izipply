-- Which jobs have a status that differs from their newest status event?
-- Lists every job (deleted ones included) whose status column disagrees with the
-- status of its most recent status_events row, ordered by event time.
SELECT
  j.id,
  j.company,
  j.title,
  j.status AS job_status,
  e.status AS newest_event_status,
  e.at AS newest_event_at,
  j.deleted_at
FROM jobs j
JOIN LATERAL (
  SELECT status, at
  FROM status_events
  WHERE job_id = j.id
  ORDER BY at DESC, id DESC
  LIMIT 1
) e ON true
WHERE e.status <> j.status
ORDER BY e.at DESC, j.id;
