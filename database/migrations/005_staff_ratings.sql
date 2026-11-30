-- Staff performance ratings: center management, the general supervisor and the production manager
-- rate the reader, mujiz, technician, reviewers and mixing lead on their work in a project.
-- One rating per (project, person, project role, rater); the rater can edit it later.
CREATE TABLE staff_ratings (
  id           BIGSERIAL PRIMARY KEY,
  project_id   BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id      BIGINT NOT NULL REFERENCES users(id),
  project_role TEXT NOT NULL CHECK (project_role IN ('reader', 'mujiz', 'technician', 'reviewer1', 'reviewer2', 'final_reviewer', 'mixing_lead')),
  rated_by     BIGINT NOT NULL REFERENCES users(id),
  scores       JSONB NOT NULL,                                   -- { criterion_code: 1..5 }
  overall      NUMERIC(3,2) NOT NULL CHECK (overall BETWEEN 1 AND 5),
  comment      TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (user_id <> rated_by),
  UNIQUE (project_id, user_id, project_role, rated_by)
);
CREATE INDEX staff_ratings_user_idx ON staff_ratings(user_id);
CREATE INDEX staff_ratings_project_idx ON staff_ratings(project_id);
