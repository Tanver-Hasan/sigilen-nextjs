-- Apply once as the schema owner. The app needs SELECT, INSERT, UPDATE and DELETE only.
CREATE TABLE public.sigilen_sessions (
  issuer text NOT NULL,
  client_id text NOT NULL,
  id text NOT NULL,
  session_data jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (issuer, client_id, id)
);

CREATE INDEX sigilen_sessions_subject ON public.sigilen_sessions (issuer, client_id, (session_data->>'sub'));
CREATE INDEX sigilen_sessions_sid ON public.sigilen_sessions (issuer, client_id, (session_data->>'oidcSid'));
CREATE INDEX sigilen_sessions_expiry ON public.sigilen_sessions (expires_at);
