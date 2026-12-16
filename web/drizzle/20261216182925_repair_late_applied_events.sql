-- Jobs recorded in a batch or imported with an older applied_at got their single applied event stamped at
-- recording time. Move that event back to applied_at when there is exactly one applied event, remember the
-- old moment so a stale device push cannot bring it back, and bump each changed job's revision without
-- touching its status or update time.
WITH candidates AS (
  SELECT se.id, se.job_id, se.at AS old_at, j.applied_at AS new_at
  FROM status_events se
  JOIN jobs j ON j.id = se.job_id
  WHERE se.status = 'applied'
    AND j.applied_at IS NOT NULL
    AND se.at > j.applied_at
    AND (
      SELECT count(*) FROM status_events other
      WHERE other.job_id = se.job_id AND other.status = 'applied'
    ) = 1
),
remembered AS (
  INSERT INTO superseded_status_events (job_id, status, at, reason)
  SELECT job_id, 'applied', old_at, 'corrected' FROM candidates
  ON CONFLICT DO NOTHING
),
moved AS (
  UPDATE status_events se
  SET at = c.new_at
  FROM candidates c
  WHERE se.id = c.id
  RETURNING se.job_id
)
UPDATE jobs SET updated_at = updated_at WHERE id IN (SELECT job_id FROM moved);
