# Production reconstruction

Downloaded public production bundle from earnest-hamster-73cca8.netlify.app (index, JS/CSS, manifest, icons incl. 512, Roboto fonts). Viewport user-scalable/maximum-scale removed. Pinch zoom + light glass theme adapted to clinic-viewer and activity-viewer. Auth function: 180-day sliding encrypted refresh cookie, env aliases/default client ID/allowlist; GOOGLE_CLIENT_SECRET still required in Netlify env (SESSION_SECRET falls back to client secret if unset). No deploy/push in this reconstruction.
