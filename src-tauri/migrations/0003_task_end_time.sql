-- Tasks can take a time range (10:00–11:00): due_time is the start, end_time the optional end.
ALTER TABLE task ADD COLUMN end_time TEXT;            -- 'HH:MM' local, NULL = just a point in time
ALTER TABLE task_occurrence ADD COLUMN end_time TEXT; -- copied from task.end_time
