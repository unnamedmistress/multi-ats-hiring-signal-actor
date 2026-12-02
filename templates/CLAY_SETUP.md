# Clay HTTP API Enrichment Setup (2-Minute Guide)

Use this to replace $30/1K Claygent web-research runs with deterministic ~$2/1K ATS hiring signals.

1. In your Clay company table (with a `Domain` column), click **Add Enrichment -> HTTP API**.
2. Set **Method:** `POST`
3. Set **Endpoint:** `https://<YOUR_ACTOR_STANDBY_URL>.apify.actor/api/hiring-signals`
4. Add Header: `Authorization: Bearer <YOUR_APIFY_API_TOKEN>`
5. Set **Body (JSON):**
```json
{
  "domains": ["/Domain"],
  "postedWithinHours": 168,
  "includeDescriptionText": false
}
```
6. Click **Run** and map these output fields to Clay columns:
   - `totalMatchedSignals` (number of fresh jobs in the last 7 days)
   - `signals[0].title` (newest role)
   - `signals[0].tech_mentions` (detected B2B tools)
   - `signals[0].salary_min` / `signals[0].salary_max`
   - `signals[0].apply_url`
