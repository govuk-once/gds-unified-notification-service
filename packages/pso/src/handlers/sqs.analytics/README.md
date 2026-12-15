## Analytics

Terminal stage that fans events from every other stage into the notification's status history, campaign counters, and long-term export storage. Every `AnalyticsService.publish*` call across the whole system ends up here.

- **Type:** SQS (batch, partial failure reporting)
- **Operation ID:** `analytics`
- No feature flag gate (`enableConfig` unset).

### Sample event

```json
{
  "Records": [
    {
      "messageId": "19dd0b57-b21e-4ac1-bd88-01bbb068cb78",
      "body": "{\"OrganisationID\":\"ORG01\",\"DepartmentID\":\"TEST01\",\"NotificationID\":\"337f6248-ed5b-4b73-be0b-4e9a2f8636e0\",\"EventID\":\"EVENT01\",\"Event\":\"VALIDATED\",\"EventDateTime\":\"2026-01-22T00:00:01Z\",\"APIGWExtendedID\":\"testExample\",\"CampaignID\":\"CAMP01\",\"EventReason\":\"testing\"}",
      "attributes": { "ApproximateReceiveCount": "1" },
      "eventSource": "aws:sqs"
    }
  ]
}
```

### Infrastructure

- **SQS in** - the `analytics` queue, written to by `postMessage`, `sqs.validation`, `sqs.processing`, `sqs.dispatch`, `patchNotification`, and `deleteNotification`.
- **DynamoDB** - `NotificationEventService.applyEvent` writes the event to the Messages record's `Events` list:
  - Without a `CampaignID`, a single conditional `UpdateItem` via `NotificationsDynamoRepository.applyEvent`.
  - With a `CampaignID`, one `TransactWriteItems` call via `DynamoTransactionService.transact`. It holds the event update from `NotificationsDynamoRepository.buildApplyEventUpdate` (always first) and the Campaigns increment from `CampaignsDynamoRepository.buildIncrementCampaignUpdate`. Either both are persisted or neither is. A campaign increment is never written without the event update.
- **CloudWatch Logs** - `AnalyticsLogService.logAnalytics` writes a CSV line into the analytics export log group (later exported to S3 by `schedule.analyticsExport`). Values containing a comma, quote or line break are quoted, so any event can be exported. Runs after the event has been applied, or after it is found to be already applied. A failed export fails the record so it is retried.
- **ElastiCache (Redis)** - not written by this handler. `AnalyticsLogService` uses it to cache the current log stream name.
- **VPC** - runs inside the private VPC subnets (needed for the ElastiCache connection used by `AnalyticsLogService`).
- Does not publish to any further queue - this is the end of the chain, aside from the scheduled CloudWatch to S3 export.

### Idempotency

SQS delivers at least once, and a record that fails is redelivered up to 3 times before going to the DLQ. To make that safe, the event update (sent alone or in the transaction) is applied at most once per `EventID`:

- The Messages record keeps an `AppliedEventIDs` string set. The event update adds the `EventID` to it, with the condition `attribute_exists(NotificationID) AND NOT contains(AppliedEventIDs, :eventID)`.
- If the condition fails and the existing record already holds the `EventID`, the record is a duplicate. Nothing is written to DynamoDB, but the event is exported again (see [Export delivery](#export-delivery)).
- Because the campaign increment only ever shares a transaction with the event update, it is guarded by the same condition.
- Both write paths pass a failed condition to `NotificationsDynamoRepository.resolveApplyEventConditionFailure`, so duplicates and missing notifications are handled the same way.
- If the condition fails because the notification does not exist, `NotFoundError` is thrown and the record follows the normal retry and DLQ behaviour.

`AppliedEventIDs` is not part of `IMessageRecordSchema`, so it is stripped from every record read through the repository and never reaches the Flex or PSO APIs.

### Export delivery

The analytics export is at least once: an event may appear more than once in the export, but is not missed. A duplicate row can be removed downstream by `EventID` (the first CSV column), while a missing row cannot be recovered.

- A failed export fails the record. The retry does not reapply the event to DynamoDB (it is already applied) but exports it again. After 3 receives the record goes to the analytics DLQ, which can be redriven safely.
- An already applied event is exported again, as the previous attempt may have stopped (e.g. a timeout) after the DynamoDB write but before the export.

### Failure handling

| Failure                                                           | Record outcome                                                                                                                                                                                               |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Schema validation                                                 | Batch item failure                                                                                                                                                                                           |
| DynamoDB write fails (throttling, conflict, missing notification) | Batch item failure, nothing persisted, retried then DLQ                                                                                                                                                      |
| `EventID` already applied                                         | Success, nothing written to DynamoDB, event exported again                                                                                                                                                   |
| Analytics log export                                              | Batch item failure, retried then DLQ. Logged at error level and `ANALYTICS_LOG_EXPORT_FAILED` emitted. Sustained failures raise the `AnalyticsLogExportFailed` alarm (see [docs/alarms.md](/docs/alarms.md)) |

### Logic

```mermaid
sequenceDiagram
    participant AnalyticsQueue as SQS: analytics
    participant Analytics
    participant Events as NotificationEventService
    participant DynamoDB as DynamoDB: Messages + Campaigns
    participant CloudWatch as CloudWatch Logs

    AnalyticsQueue->>Analytics: record batch
    Analytics->>Analytics: validate schema (IAnalyticsSchema)
    Analytics->>Events: applyEvent(entry)
    alt no CampaignID
        Events->>DynamoDB: UpdateItem(append event) if EventID not applied
    else CampaignID present
        Events->>DynamoDB: TransactWriteItems(append event, increment campaign) if EventID not applied
    end
    Note over Analytics,DynamoDB: an already applied event writes nothing but is still exported
    Analytics->>CloudWatch: logAnalytics(entry)
    opt export fails
        Analytics-->>AnalyticsQueue: batch item failure, emit ANALYTICS_LOG_EXPORT_FAILED (retried, then DLQ)
    end
```
