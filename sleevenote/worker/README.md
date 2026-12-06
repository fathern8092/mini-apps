# The backend has moved

The canonical Mini Apps AI backend is now in [`services/ai/`](../../services/ai/), shared by Sleevenote, Kart Klub and Kin's Cookbook. Keep each task's models, prompts and validation in that service; do not recreate a Worker copy here.

Use [Mini Apps connection settings](../../launcher/settings.html) to connect a browser. Existing valid Sleevenote connections migrate automatically. The service keeps the existing Worker name, URL and runtime secrets.

Read the [shared-service documentation and current deployment status](../../docs/SHARED-SERVICES.md) before publishing backend changes. A GitHub Pages update does not deploy the Worker; the actual Cloudflare Git integration must point to the canonical source.

Sleevenote's [app documentation](../README.md) describes its existing catalogue, pricing and album-research behavior.
