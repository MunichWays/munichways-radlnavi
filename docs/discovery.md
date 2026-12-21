# Discovery routing

(Moved from the main README.)

## Discovery routing (2.4.0, MunichWays app #299)

`variant=discovery` uses a separate OSRM graph and API, with the same route,
navigation and comfort-analysis contract as Standard. The OSRM weight is
`relaxed_cycling`. Cycling access, one-way restrictions, physical speeds,
stair/pushing penalties and crossing guidance remain inherited from Standard.
Class:bicycle and quiet highway types receive stronger selection preferences;
compacted/fine_gravel is acceptable, rougher tracks still receive a penalty.
Highway types are only a proxy for quiet/green surroundings, not a safety promise.
V20 Geheimtipps add a bounded 20% preference to their mapped OSM way IDs. They
are preferences, never forced intermediate stops. Unmapped tips cannot affect
the OSRM graph. The V20 file is validated and hashed during the Discovery image
build; an empty/corrupt lookup fails that build rather than silently losing tips.
The cloud build supplies a fresh V20_SNAPSHOT build key on every rollout so
weekly refreshes cannot reuse a stale cached V20 download. Standard and Direct
do not download it or change their graph weights.

Deploy the 2.4.0 backend first, then Standard routing/Direct as usual. Run
`cloudbuild-discovery.yaml` (or manual-discovery-deploy workflow) to build from
Standard's deployed PBF, deploy the isolated services, verify the profile,
intermediate stops, guidance and comfort endpoint, then advertise Discovery.
It uses the same deployed backend image and geo database as Standard. Backend
updates synchronize enabled workers; weekly graph refresh also refreshes enabled
Discovery. The app falls back to BRouter trekking if Discovery is unavailable.
No services are deployed merely by changing source files.

For local use build the standard routing image first, then use
`docker compose -f compose.yaml -f compose.direct.yaml -f compose.discovery.yaml up --build`.
Discovery API uses port 8002. For a web test use `?variant=discovery`; the mobile
app offers Discovery tour (relaxed) as its second recommendation. Saved/shared
snapshots retain the variant. Validate phone routing, stops, shortest comparison,
network recovery and automatic rerouting before production release.

## Discovery profile finetuning (2.4.0)

Discovery reduces the previous residential selection rate by 10% and the
tertiary/tertiary_link rate by 20%. A footway bonus applies only when the shared
bicycle profile already permits cycling; pushing or prohibited directions
receive no bonus. This separates the legally rideable parallel shared path
from Schlosschmidstrasse in the frozen Munich regression. Physical speeds,
one-way/access rules and Standard/Direct remain unchanged. The routing version
is still 2.4.0. Activating the change requires rebuilding/deploying the Discovery
graph; an API/frontend-only rollout does not change graph weights.

## Discovery warm instances: disabled draft

Scheduled warm instances were evaluated but rejected because of their ongoing
cost. Production keeps minimum instances at zero. The Discovery build does not
call the draft warmup helper, create schedules or enable minimum instances.
The following files are retained only as a draft for a future explicit decision:

- `backend/configure_discovery_warmup.py`: four OAuth-authenticated Cloud Scheduler
  jobs for a minimum of one Discovery API/routing instance from 05:00 until 00:00
  Europe/Berlin, zero overnight. Includes DST and deploy-boundary reconciliation.
- `backend/setup_discovery_warmup.ps1`: one-time Scheduler/IAM prerequisites.
- `backend/tests/test_discovery_warmup.py`: time windows and failure/retry checks.

Do not run the setup script or helper with `--apply` without a new decision to
activate paid warm instances. A normal Discovery deployment leaves them disabled.
No warmup jobs or permissions were created during implementation.

Local checks: `python -m unittest discover -s backend/tests -p test_discovery_warmup.py`.
Windows Python needs `python -m pip install tzdata` for the IANA time zone data.
