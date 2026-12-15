# Deprecated: staged Go cutover runbook

RestFlow has not been deployed. The old staged cutover procedure assumed an existing NestJS staging deployment and a `TENANT_STRICT` toggle. Those assumptions are not applicable.

Use [`RESTFLOW_FIRST_DEPLOYMENT_RUNBOOK.md`](RESTFLOW_FIRST_DEPLOYMENT_RUNBOOK.md) for the first deployment. Tenant membership enforcement is mandatory in every environment; do not set `TENANT_STRICT=false`.
