# Intermedia official developer API (Extend API / developer.intermedia.com): SMS and texting coverage

Method: every spec and dev-guide file the portal serves was downloaded on 2026-12-03 with curl and searched with jq and grep for sms|mms|text|message|send|outreach|campaign|chat|channel. The portal's lunr search index (`https://developer.intermedia.com/index.json`, 204 entries) and `https://developer.intermedia.com/assets/scripts/versioning.js` (the list of spec versions) were used to make sure no spec was missed. The local copies are in `/tmp/claude-1000/-home-joof-MathnasiumScheduling/fefce95b-becf-52fd-8890-8499c68ed678/scratchpad/im2/`.

## Q1: Across all spec files, is there any SMS/MMS send endpoint from a Unite business number?

### Takeaway
No. None of the Unite Extend API specs at `https://api.intermedia.net` has an endpoint that sends SMS or MMS from a user's DID or from the Company Messaging main number. The only Unite SMS endpoint is a read-only history endpoint. The only official endpoints that send SMS at all are in the separate **Contact Center** REST API ("Dynamic Notifications" campaigns, `/v3/dynotes/...`). That API is hosted on `popN-apps.mycontactcenter.net`, uses its own token, and needs a Contact Center subscription.

### Cited Findings
**Inventory of specs the portal serves.** versioning.js and sitemap.xml list these spec groups: analytics, meeting, cc, calling, partner, address_book, webhooks, plus context and messaging. — [versioning.js](https://developer.intermedia.com/assets/scripts/versioning.js); [sitemap.xml](https://developer.intermedia.com/sitemap.xml)

- **Spec URLs that exist:**
  - [calling/openapi.json](https://developer.intermedia.com/api/spec/calling/openapi.json) (Voice API v2)
  - [analytics/openapi.json](https://developer.intermedia.com/api/spec/analytics/openapi.json)
  - [address_book/openapi.json](https://developer.intermedia.com/api/spec/address_book/openapi.json) (v3)
  - [messaging/openapi.json](https://developer.intermedia.com/api/spec/messaging/openapi.json) ("Messaging API 1")
  - [context/openapi.json](https://developer.intermedia.com/api/spec/context/openapi.json)
  - [webhooks/v2/openapi.json](https://developer.intermedia.com/api/spec/webhooks/v2/openapi.json) and [webhooks/v3/openapi.json](https://developer.intermedia.com/api/spec/webhooks/v3/openapi.json)
  - [cc/v1/openapi.json](https://developer.intermedia.com/api/spec/cc/v1/openapi.json), [cc/v2/openapi.json](https://developer.intermedia.com/api/spec/cc/v2/openapi.json) and [cc/v3/openapi.json](https://developer.intermedia.com/api/spec/cc/v3/openapi.json)
  - [meeting/openapi.yaml](https://developer.intermedia.com/api/spec/meeting/openapi.yaml)
  - [partner/v3/openapi.yaml](https://developer.intermedia.com/api/spec/partner/v3/openapi.yaml)
- **Spec URLs that return 404:**
  - `/api/spec/{sms,texting,company-messaging,notifications,chat,voice,contacts,digital,omnichannel,presence,recording,provisioning}/openapi.json`
  - `/api/spec/messaging/v2|v3/openapi.json`, `/api/spec/context/v2/openapi.json`, `/api/spec/calling/v3/openapi.json`
  - `/api/spec/cc/openapi.json` and `/api/spec/meeting/openapi.json` (these groups are only served at versioned paths or as .yaml)

**Count of "sms" in each spec:**

| Spec | "sms" count |
|---|---|
| calling | 0 |
| analytics | 0 |
| address_book | 0 |
| context | 0 |
| webhooks v2 | 0 |
| webhooks v3 | 0 |
| meeting | 0 |
| partner v3 | 0 |
| messaging | 17 (all in the history endpoint and its schemas) |
| cc v3 | 86 (Dynamic Notifications and chat history) |

**The only Unite SMS endpoint is read-only.** `GET /messaging/v2/accounts/_me/sms/users/history` (tag "SMS", summary "Get User SMS History"). It "Allows end users to retrieve SMS messages that were sent/received in a specified timeframe". It requires the **api.service.messaging** scope (client-credentials flow) and takes the query parameters `dateFrom`, `dateTo`, `offsetId` and `count`. — [messaging spec](https://developer.intermedia.com/api/spec/messaging/openapi.json) / [portal](https://developer.intermedia.com/api/spec/messaging/index.html#get-/messaging/v2/accounts/_me/sms/users/history)

- **History record schema.** `SmsMessageViewModel` has these fields:
  - `uuid`, `jid`, `phoneNumber` ("The phone number of the participant")
  - `direction` ("in, out")
  - `id`, `dateTime`
  - `subtype` ("Possible values: sms, mms")
  - `attachment`, `text`

  This is the only place in the Unite specs that mentions "mms". — [messaging spec](https://developer.intermedia.com/api/spec/messaging/openapi.json)

**Every Messaging API endpoint** (from the spec and index.json):
- `GET`, `PUT` and `DELETE /messaging/v1/presence/accounts/_me/users/{unifiedUserId}`
- `POST /messaging/v1/subscriptions/accounts/_me/users/_all`
- `POST /messaging/v1/subscriptions/{id}/renew`
- `DELETE /messaging/v1/subscriptions/{id}`
- `GET /messaging/v2/accounts/_me/sms/users/history`
- `GET /messaging/v2/accounts/_me/chat/channels`
- `GET /messaging/v2/accounts/_me/chat/channels/_delta`
- `GET /messaging/v2/accounts/_me/chat/channels/{id}`
- `GET /messaging/v2/accounts/_me/chat/channels/{id}/history`
- `GET /messaging/v2/accounts/_me/chat/channels/{id}/members`
- `GET /messaging/v2/accounts/_me/chat/groups/{id}/members`
- `GET /messaging/v2/accounts/_me/chat/users/history`
- `GET /messaging/v2/accounts/_me/users/_me/chat/channels`
- `POST /messaging/v2/accounts/_me/users/_me/chat/message`
- `POST /messaging/v2/accounts/_me/users/_me/channel/message`

The two POST message endpoints are the only "send" endpoints, and both are for internal chat. — [index.json](https://developer.intermedia.com/index.json)

**Other Unite specs have nothing text-related.**
- The Calling/Voice spec is calls, call recordings, voicemail, hunt groups, devices, caller ID, phone numbers and subscriptions.
- Meeting has only `/meetings/v1/user` and `/meetings/v1/meeting/start/details`.
- Partner v3 (provisioning) covers accounts, plans, numbers, trunks, voice devices, users and locations, with no SMS.
- Context has only `GET /ctx-context/v1/service/interactions/{interactionId}/context/views/{viewId}`.

Sources: [calling](https://developer.intermedia.com/api/spec/calling/openapi.json); [meeting](https://developer.intermedia.com/api/spec/meeting/openapi.yaml); [partner v3](https://developer.intermedia.com/api/spec/partner/v3/openapi.yaml); [context](https://developer.intermedia.com/api/spec/context/openapi.json)

### Inferences
- Outbound SMS from a Unite DID or the Company Messaging number cannot be done through any documented public Extend API as of 2026-12-03. A program can read SMS history (including outbound messages sent from the Unite app) but cannot create new messages.
- The partner spec is not in the portal's search index.json, but sitemap.xml and versioning.js list it. It has no SMS content either.

### Gaps
- The portal has no public changelog or release notes. Only versioning.js shows which versions exist, so I can't tell whether a send-SMS endpoint is planned.
- The scan only covers what developer.intermedia.com publishes. Private or partner-only APIs, such as whatever the Unite client apps use internally, are not documented there and were not examined.

## Q2: Does the Contact Center (cc) API send SMS? (outreach / "voice, SMS and e-mail")

### Takeaway
Yes, but only as Contact Center "Dynamic Notifications" campaigns. You create a campaign with `SMSOptions.DeliveryEnabled` and a `FromNumber`, then add contacts whose `SMSInfo.Destination` and `SMSInfo.Text` are set. This is a separate product and API: the base URL is `https://pop1-apps.mycontactcenter.net/API` for the USA, and it uses a `token` header with accountid/username/password. It is not the Unite Extend OAuth API, and the spec does not say whether the SMS "FromNumber" can be a Unite DID or the Company Messaging number.

### Cited Findings
- **Dynamic Notifications endpoints** (cc v3, tag "DynotesCampaigns"; v1 and v2 have the same endpoints under `/v1/` and `/v2/`):
  - `GET` and `POST /v3/dynotes/campaigns`
  - `GET`, `PUT` and `DELETE /v3/dynotes/campaigns/{campaignId}`
  - `POST /v3/dynotes/campaigns/{campaignId}/pause`, `/continue` and `/cancel`
  - `GET` and `POST /v3/dynotes/campaigns/{campaignId}/audiofile/{fileName}`
  - `GET` and `POST /v3/dynotes/campaigns/{campaignId}/contacts`
  - `GET`, `PUT` and `DELETE /v3/dynotes/campaigns/{campaignId}/contacts/{contactId}`
  - `/v3/dynotes/folders`, `/v3/dynotes/optoutusers` and `/v3/dynotes/optoutusers/{optOutUserId}`

  — [cc v3 spec](https://developer.intermedia.com/api/spec/cc/v3/openapi.json)
- **`POST /v3/dynotes/campaigns` ("Creates a new campaign").** The body has `VoiceOptions`, `EmailOptions` and `SMSOptions`. `SMSOptions` has these fields:
  - `DeliveryEnabled` ("SMS delivery enabled")
  - `FromNumber` ("SMS from number")
  - `TextToSend` ("Text to send in the SMS")
  - `SMSNumberRequiredInContact`
  - `SMSAckResponses` (up to 5 expected replies, `AutoReplyForUnexpectedResponse`, and actions: "1: Acknowledge, 2: Acknowledge and send to chat queue, 3: Acknowledge and send to email, 4: Acknowledge and Optout, 5: Acknowledge and send to web service")
  - `NotificationsPerHour` ("Number of SMS that can be sent in an hour")

  — [cc v3 spec](https://developer.intermedia.com/api/spec/cc/v3/openapi.json)
- **`POST /v3/dynotes/campaigns/{campaignId}/contacts` ("Creates a new contact for a campaign").** The body has `VoiceInfo`, `EmailInfo` and `SMSInfo`. `SMSInfo` has `Destination` ("Destination to deliver the SMS message"), `Text` ("Text to send in the SMS") and `RetryCount`. The contact response also has `DeliveryStatus`, `DeliveryLastErrorCode` and `SMSInfo.AckText`. — [cc v3 spec](https://developer.intermedia.com/api/spec/cc/v3/openapi.json)
- **Opt-outs.** Opt-out users use `ContactInfoTypeId` (1: SMS, 2: Email, 3: Voice). `/v3/hist/incomingchats/{date}` returns chat sessions with `SessionTypeId` (0: normal chat, 2: SMS), which is inbound Contact Center SMS chat history. — [cc v3 spec](https://developer.intermedia.com/api/spec/cc/v3/openapi.json)
- **Auth and hosting are separate from Unite Extend.**
  - Base URLs: Canada `https://pop0-apps.mycontactcenter.net/API`, USA `https://pop1-apps.mycontactcenter.net/API`, London pop2, Sydney pop3, Japan pop4.
  - Tokens come from `POST /v3/tokens` with `{"accountid","username","password"}` and expire after 20 minutes. A token generated in the Contact Center Portal (Integrations > REST API) expires 6 months after last use.
  - The token goes in a header named `token`.
  - The spec is Swagger 2.0 with `basePath: /api` and no OAuth scopes.

  — [cc custom-authorization.md](https://developer.intermedia.com/api/spec/cc/articles/custom-authorization.md); [cc v3 spec](https://developer.intermedia.com/api/spec/cc/v3/openapi.json)
- **Other cc v3 paths** (agents, cca/telagents sessions, `/v3/dialer/entry/{listCode}/{queueId}`, hist, listings, realtime) have no other SMS-send path. — [cc v3 spec](https://developer.intermedia.com/api/spec/cc/v3/openapi.json)

### Inferences
- A one-off SMS could probably be sent by creating, or reusing, a Dynamic Notifications campaign with only SMS enabled and posting one contact to it. That needs an Intermedia Contact Center license and SMS-capable numbers provisioned in Contact Center. It is a workaround, not a "send SMS from my Unite DID" API.
- The spec doesn't say whether a Unite DID or the Company Messaging main number can be used as `FromNumber`. Contact Center numbers are normally provisioned separately, so I assume they can't be, but that is not confirmed.

### Gaps
- Pricing, 10DLC/A2P registration requirements, and whether Dynamic Notifications is included in a given Contact Center tier are not documented in the spec.
- No public evidence connects the cc SMS numbers to Unite Company Messaging.

## Q3: Webhooks and events: is there any messaging/SMS event (v2/v3)?

### Takeaway
No SMS or messaging events exist. Webhooks v3 (`/notifications/v3/...`) documents only voice call-control, presence and call-recording-summary events. The Messaging API's own notification hub (`/messaging/v1/subscriptions`) only carries presence events.

### Cited Findings
- **Webhooks v2 endpoints:**
  - `POST /notifications/v2/accounts/_me/subscriptions`
  - `POST .../{subscriptionId}/_renew`
  - `DELETE .../{subscriptionId}`

  **Webhooks v3 endpoints:**
  - `POST /notifications/v3/accounts/_me/subscriptions`
  - `POST .../{subscriptionId}/renew`
  - `GET .../{subscriptionId}`
  - `DELETE .../{subscriptionId}`

  The scope is `api.service.notifications`. — [webhooks v2](https://developer.intermedia.com/api/spec/webhooks/v2/openapi.json); [webhooks v3](https://developer.intermedia.com/api/spec/webhooks/v3/openapi.json)
- **Event names** that appear anywhere in the webhooks specs and articles:
  - `voice.call-control.*`
  - `voice.call-control.ringing`
  - `voice.call-control.call-finished`
  - `voice.call-recording.summary`
  - `messaging.presence-control.changed`

  The v3 subscribe guide says the `events` value depends on "whether you are subscribing to **Presence** or a **Voice** notifications". — [v3 subscribe-notifications.md](https://developer.intermedia.com/api/spec/webhooks/articles/v3/subscribe-notifications.md); [v3 voice-events.md](https://developer.intermedia.com/api/spec/webhooks/articles/v3/voice-events.md); [v3 call-summary-events.md](https://developer.intermedia.com/api/spec/webhooks/articles/v3/call-summary-events.md); [presence-events.md](https://developer.intermedia.com/api/spec/webhooks/articles/presence-events.md)
- **Dev-guide lists.** Webhooks v3 dev-guides lists custom-authorization, getting-started, subscribe, receive, voice-events, presence-events and call-summary-events. There is no messaging or SMS events guide. — [webhooks v3 dev-guides.json](https://developer.intermedia.com/api/spec/webhooks/v3/dev-guides.json)
- **Messaging notification hub.** It supports only `"events": ["*"]`, delivered through *OnPresenceEvent* (SignalR channel at `extend-events.intermedia.net`), with the `api.service.messaging` scope. — [messaging notifications-hub.md](https://developer.intermedia.com/api/spec/messaging/articles/notifications-hub.md)
- **Articles.** None of the dev-guide articles fetched for cc, messaging, webhooks (v2 and v3), calling, context, meeting or partner contains "sms", "mms" or "text message". — articles under `https://developer.intermedia.com/api/spec/{name}/articles/*.md`

### Inferences
- An inbound SMS can't trigger a webhook through the official API. The only way to detect one is to poll `GET /messaging/v2/accounts/_me/sms/users/history`.

### Gaps
- `custom-overview.md` was not found for any group (`/api/spec/{name}/articles/custom-overview.md` returned 404 for every group tried).

## Q4: What scopes exist? Is there any SMS or messaging write scope?

### Takeaway
There is no SMS-specific scope such as `api.user.sms` or `messaging.write`. The only messaging scopes are `api.service.messaging` (service account: SMS history, chat history, presence, subscriptions) and `api.user.messaging` (user auth code: the two chat-send endpoints).

### Cited Findings
- **Every Extend OAuth scope string** that appears across the specs:
  - `api.service.address-book`, `api.user.address-book`
  - `api.service.analytics.main`
  - `api.service.context.read`
  - `api.service.messaging`, `api.user.messaging`
  - `api.service.notifications`
  - `api.service.voice.call-blocking`, `api.service.voice.call-recordings`, `api.service.voice.hunt-groups`, `api.service.voice.user-info`
  - `api.user.video-conference`
  - `api.user.voice.calling-devices`, `api.user.voice.calls`, `api.user.voice.phone-numbers`, `api.user.voice.properties`, `api.user.voice.voicemails`

  `offline_access` is also used, for refresh tokens. — specs listed in Q1; [messaging custom-authorization.md](https://developer.intermedia.com/api/spec/messaging/articles/custom-authorization.md)
- **Token endpoint.** Tokens come from `POST https://login.intermedia.net/user/connect/token`. Clients are registered in HostPilot ("Unite Extend API access"). — [index.json auth-guide text](https://developer.intermedia.com/index.json)
- **KB article on registering clients.** Credentials are created at "HostPilot > Intermedia Unite > Apps & Integrations > Unite Extend API access". "Service Accounts grant full account-level API access." — [Intermedia KB 23712](https://support.intermedia.com/app/articles/detail/a_id/23712)

### Inferences
- Even a full-access service account can only do what the documented endpoints allow, and none of them sends SMS.

### Gaps
- None.

## Q5: Can the chat-message endpoint take a phone-number recipient (i.e., send SMS)?

### Takeaway
No. `ChatMessageRequestToUser.target` is a `UserTarget` that takes only a UUID `id`, and `additionalProperties` is false. The channel variant takes only a channel `jid`. Neither accepts a phone number, so these endpoints can't be used to send SMS.

### Cited Findings
- **`POST /messaging/v2/accounts/_me/users/_me/chat/message`** ("Send Chat Messages to User"):
  - Scope: **api.user.messaging**, via the Auth Code flow.
  - Body: `ChatMessageRequestToUser` = `{target: UserTarget, payload: Payload}`, both required, `additionalProperties: false`.
  - `UserTarget` = `{id: string(format uuid), "Target user Id"}`, required, `additionalProperties: false`.
  - `Payload` = `{text (required, "Plain text to be sent"), rtf}`.

  — [messaging spec](https://developer.intermedia.com/api/spec/messaging/openapi.json)
- **`POST /messaging/v2/accounts/_me/users/_me/channel/message`** ("Send Chat Messages to Channel"): the body is `ChatMessageRequestToChannel`, with `target: ChannelTarget {jid: "Target channel identifier"}`. The sample is `"jid": "xxxxxxxx-...@somedomain.net"`. — [messaging spec](https://developer.intermedia.com/api/spec/messaging/openapi.json)
- **Both endpoints use the Auth Code flow.** Messages are sent as the authenticated user (`users/_me`), not as a service account. — [messaging spec](https://developer.intermedia.com/api/spec/messaging/openapi.json)

### Inferences
- Unite SMS conversations show up in the app as conversations keyed by phone number, not as chat channels with a jid. It's untested whether an SMS conversation has a channel jid that `channel/message` would accept. The spec gives no sign that it does, and the endpoint is documented for chat channels only. Treat it as unsupported.

### Gaps
- Not tested against a live tenant, since CLAUDE.md says not to test unless asked. A live probe would be needed to settle whether an SMS thread has a usable jid.
