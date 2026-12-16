# Third-party evidence: sending SMS/MMS from Intermedia Unite numbers by software

Research date: 2026-12-03. A public search can only show that no evidence turned up, which is not proof that a capability doesn't exist. Every claim below has a URL.

## Do integration marketplaces list an Intermedia connector with a "send SMS" action?

### Takeaway
No public marketplace connector sends texts through Intermedia Unite. Zapier has no Intermedia Unite app. Intermedia's own integrations (Salesforce, HubSpot, Clio, Zendesk, dental and EHR systems, and others) cover calling: click-to-call and screen pops. The only connectors that mention automated SMS belong to Intermedia **Contact Center**, a separate product, and none of them describes how the texts are sent.

### Cited Findings
- Zapier's app-search API returns `"No Service matches the given query."` for "intermedia", "intermedia-unite" and "unite", and `zapier.com/apps/intermedia-unite/integrations` returns HTTP 404. Checked 2026-12-03. — [Zapier app search](https://zapier.com/api/v4/apps/search/?q=intermedia), [Zapier URL](https://zapier.com/apps/intermedia-unite/integrations)
- The only Intermedia-branded Zapier app found is AnyMeeting, Intermedia's older video-meeting product. Zapier pairs it with third-party SMS apps such as TextMagic, so the texting comes from TextMagic, not Intermedia. — [Zapier AnyMeeting + TextMagic](https://zapier.com/apps/anymeeting/integrations/textmagic)
- Web searches for an Intermedia connector on Zapier returned only unrelated products, such as "V-Unite", a virtual-events platform. — [Zapier V-Unite](https://zapier.com/apps/sms/integrations/v-unite)
- Intermedia's integrations directory lists these for Unite: Algo, athenahealth, CDK Global, Clio, Cloud 9, Curve Dental, DealerSocket, Denticon, Dentrix, Dolphin, Eaglesoft, eClinicalWorks, HubSpot, ModMed, NextGen, Open Dental, OrthoTrac, Pipedrive, PracticeWorks, Reynolds & Reynolds, Google Workspace, Salesforce, Microsoft Dynamics, Microsoft Teams, Citrix VDI, Slack, NetSuite, Outlook, M365, ServiceNow, SugarAI, Zendesk and Zoho. ConnectWise appears only under Contact Center. The only Unite entry that mentions SMS is Microsoft Teams ("voice, SMS, archiving, and Contact Center" inside Teams). — [Intermedia integrations](https://www.intermedia.com/integrations)
- Intermedia's Unite for Salesforce page describes click-to-call and incoming-call screen pops and does not mention SMS. — [Unite for Salesforce](https://www.intermedia.com/integration/unite-for-salesforce)
- Intermedia's Teams product lets a person send and receive SMS/MMS inside the Teams client. Search results gave no sign that this can be automated. — [Intermedia for Teams: Phone & SMS](https://www.intermedia.com/products/teams/phone-sms)
- The Contact Center + Commure integration says it can "Automate voice, SMS, or email messages for appointment reminders, lab results, pre-visit checklists, or patient surveys". The page names no mechanism (no campaigns, workflows or API) and says what's possible "depends on the APIs Commure makes available". — [Contact Center for Commure](https://www.intermedia.com/integration/contact-center-for-commure)
- The integrations directory describes the eClinicalWorks, NextGen, MEDITECH and Veradigm integrations as sending "automated outbound notifications to patients" without naming the channel. — [Intermedia integrations](https://www.intermedia.com/integrations)
- A search snippet says Unite for Reynolds & Reynolds pairs customer data with "automated service reminders". I did not fetch the page, so I could not confirm the channel or whether SMS goes out from a Unite number. — [Unite for Reynolds & Reynolds](https://www.intermedia.com/integration/unite-for-reynolds-reynolds)

### Inferences
- Where Intermedia advertises automated texting, it comes through the Contact Center product (outbound campaigns or EHR-triggered notifications), not through the texting on a Unite extension number.
- Make, Pipedream, n8n and Power Automate were not checked one by one. Since Zapier, the largest marketplace, has no Intermedia Unite app, the others are unlikely to have one either, but this was not verified.

### Gaps
- I did not fetch the individual AppExchange, HubSpot, Zendesk, Clio or ConnectWise listings. I relied on Intermedia's own descriptions of them.
- I could not determine whether the Contact Center integrations that send reminders use the customer's Unite numbers or separate Contact Center numbers.

## Is there public code calling api.intermedia.net SMS endpoints?

### Takeaway
GitHub has no public code that sends SMS through `api.intermedia.net`. Intermedia's own SDKs and samples cover Voice (calls, voicemail), Meetings, Analytics, Address Book and Contact Center, with nothing for SMS. One hint does turn up: Intermedia's fork of the Smack XMPP library has `sms` and `mms` message subtypes, which suggests Unite's in-app texting runs over XMPP. That is an internal client protocol, not a supported API.

### Cited Findings
- GitHub code search for `"api.intermedia.net"` returned 11 hits. Four are Intermedia's samples (meeting, analytics, address-book and voice APIs), one is the .NET SDK, and one is a third-party OpenAPI schema. The rest are bug-bounty subdomain lists and a Chrome-extension manifest dataset. None involves SMS. — [intermedia-net/extend-api-samples](https://github.com/intermedia-net/extend-api-samples), [intermedia-net/extend-dotnet-sdk](https://github.com/intermedia-net/extend-dotnet-sdk), [shiftnerd/OpenAPISchemas](https://github.com/shiftnerd/OpenAPISchemas)
- `extend-api-samples` has only these folders: `api/address-book`, `api/analytics`, `api/meeting` and `api/voice` (calls, voicemails, voicemail settings), plus PKCE and server-to-server auth samples. — [extend-api-samples tree](https://github.com/intermedia-net/extend-api-samples)
- `extend-dotnet-sdk` ("Intermedia Extend API SDK for .NET", last pushed 2025-04-29) has clients for AddressBook, Analytics, Meetings and Voice (Calls, VoiceMails, VoiceMailsSettings), with base address `https://api.intermedia.net/`. Its only messaging-related file, `AddressBook/Models/V3/Messaging.cs`, holds just a contact's chat `jid` and an `enabled` flag. — [extend-dotnet-sdk](https://github.com/intermedia-net/extend-dotnet-sdk)
- The third-party schema `intermedia_call_api.json` defines only `/calling/v1/calls`, `/calling/v1/calls/{callId}` and `/token`, with no SMS paths. — [shiftnerd/OpenAPISchemas](https://github.com/shiftnerd/OpenAPISchemas)
- Intermedia's fork of the Smack XMPP library ("a fork of original Smack library", last pushed 2024-12-20) adds `Message.SubType { regular, attachment, sms, meeting, mms }`, `MessageSubTypeFilter.SMS`/`.MMS` and an `INCOMING_SMS_FILTER` in `ChatManager`. — [intermedia-net/smack](https://github.com/intermedia-net/smack)
- The `intermedia-net` GitHub org's repos are mostly forks of client libraries (pjproject, smack, robotjs and others), the Extend samples and SDK, and a partner-API sample for account provisioning (`AccountsApi`). None is SMS-specific. — [intermedia-net org](https://github.com/intermedia-net)
- An API directory lists Intermedia's published APIs as Voice, Meeting, Analytics, Address Book and Contact Center, with no SMS API. — [API Evangelist: Intermedia](https://providers.apievangelist.com/providers/intermedia/)
- GitHub repository search for "intermedia unite" found only SEO and download-listing stubs and one empty integration repo (`bmcneill25/unite.github.io`, 2025). — [GitHub search](https://github.com/search?q=intermedia+unite&type=repositories)

### Inferences
- In principle, software could send texts by logging into Unite's XMPP chat service as a user and posting `sms`-subtype messages. Nothing shows anyone doing this. It would be unsupported, depend on undocumented authentication, could break whenever Intermedia changes its client, and probably breaks the terms of service. It is not a realistic route.

### Gaps
- `gh` CLI search could not be used because the token was invalid. Searches ran through the GitHub MCP search API, which covers only GitHub's indexed default branches.
- npm, PyPI and gists were not searched one by one. The web searches turned up no Intermedia SMS packages.

## What do community posts (Reddit, Spiceworks, Stack Overflow) say about an Intermedia SMS API or email-to-SMS?

### Takeaway
No community threads turned up. Several targeted searches (Reddit, MSP and VoIP, "no API") returned no posts about an Intermedia or Unite SMS API or email-to-SMS. Intermedia's own support article, updated 2026-10-21, says texts are sent from the Mobile or Desktop apps and mentions no API or email-to-SMS.

### Cited Findings
- The SMS Feature Overview (last updated 10/21/2026) says: "SMS can be sent from Mobile or Desktop applications". It mentions no API or email-to-SMS. It also says Unite SMS is provisioned for person-to-person use, that bulk outbound needs registration with The Campaign Registry handled by Intermedia support ("Do not register yourself with The Campaign Registry"), and that the Contact Center is the product "specifically designed to support bulk outbound messaging". — [Intermedia Unite: SMS Feature Overview](https://support.intermedia.com/app/articles/detail/a_id/16843/~/intermedia-unite:-sms-feature-overview)
- A search snippet attributed to Intermedia says that if outbound texts to consumers are detected from numbers not on the Campaign Registry, "we will immediately deactivate your SMS account". — [FAQ: Unite SMS Guidelines and Campaign Registration for Bulk Texting](https://support.intermedia.com/app/articles/detail/a_id/28505/~/faq:-intermedia-unite-sms-guidelines-and-campaign-registration-for-bulk-texting)
- Company Messaging, a Unite add-on announced 2023-04-20, lets groups of users text from the main business number. The announcement mentions no API, automation, templates, scheduling or bulk sending. — [Intermedia blog, 2023-04-20](https://blog.intermedia.com/introducing-company-messaging-business-texting-that-elevates-customers-experiences/)
- Searching Reddit for "Intermedia" SMS API returned no Reddit results. — (search returned no reddit.com URLs)

### Inferences
- The absence of community questions fits a product where texting is app-only. It may also just mean Unite has a smaller developer community than RingCentral or Twilio.

### Gaps
- I did not search the Spiceworks, Stack Overflow or Intermedia community forums directly, because the search engine surfaced none of their threads.

## Do Unite white-label resellers document an SMS API?

### Takeaway
NEC's UNIVERGE BLUE CONNECT is a Unite white-label, and Intermedia publishes "UNIVERGE BLUE EXTEND API Samples" for it. Those samples follow the same Extend API family (voice, meetings and so on). No SMS API turned up for any reseller.

### Cited Findings
- `intermedia-net/extend-api-samples-1` is described as "UNIVERGE BLUE® EXTEND API Samples" (last pushed 2021-2022), which shows the white-label shares the Extend API. — [intermedia-net/extend-api-samples-1](https://github.com/intermedia-net/extend-api-samples-1)
- A search for a UNIVERGE BLUE CONNECT SMS API returned only unrelated vendors (8x8, Cisco, Sergel). — (no relevant URL)
- SoftwareOne's marketplace lists "Intermedia Unite Company Text Messaging" as a resold add-on. Its page was not fetched, so no API claim was checked there. — [SoftwareOne listing](https://platform.softwareone.com/product/intermedia-unite-company-text-messaging/PCP-1304-4081)

### Inferences
- Resellers use Intermedia's platform and Extend API, so if Intermedia has no SMS endpoint, they almost certainly don't either.

### Gaps
- I did not check other white-label brands or their help centers.

## Are there "SMS for Intermedia" add-on vendors that text-enable Intermedia numbers?

### Takeaway
Yes, though they are generic rather than Intermedia-specific. Hosted-SMS ("text-enable your landline/VoIP number") providers move a number's texting to their own platform while calls stay with Intermedia. MessageDesk lists "Intermedia Unite" as a supported provider by name. Intermedia's own docs confirm that only one SMS provider can serve a number at a time. A Unite number can therefore be texted from software through a third-party API, but its texting then leaves the Unite app.

### Cited Findings
- MessageDesk's landline/VoIP page lists "Intermedia Unite" among supported VoIP providers. It says calls and voice features "remain with your VoIP provider" while "The text messaging associated with the number will move to MessageDesk", and warns that "Texts stop arriving in your current phone system". It quotes 5 minutes to 72 hours after the LOA is signed. The page shows no date. — [MessageDesk: Landline & VoIP](https://docs.messagedesk.com/get-started/phone-numbers/landline-voip)
- Intermedia's SMS overview says: "You may only enable SMS with one SMS provider at a time." It tells customers with SMS from another provider to have that provider remove routing and provisioning, to prevent "snap-backs". — [Intermedia SMS Feature Overview](https://support.intermedia.com/app/articles/detail/a_id/16843/~/intermedia-unite:-sms-feature-overview)
- The same hosted-SMS setup (voice stays put, an LOA moves messaging) is offered by API providers: Telnyx Hosted SMS, Twilio Hosted Numbers, SignalWire Hosted Messaging, and Bandwidth for toll-free numbers. — [Telnyx Hosted SMS](https://developers.telnyx.com/docs/messaging/messages/hosted-sms), [Twilio Hosted Numbers](https://www.twilio.com/docs/phone-numbers/hosted-numbers), [SignalWire Hosted Messaging](https://signalwire.com/docs/platform/messaging/hosted-messaging), [Bandwidth TF text-enable](https://www.bandwidth.com/support/en/articles/12823255-can-i-use-bandwidth-to-text-enable-an-existing-toll-free-number-that-is-currently-in-use-for-voice)
- Textline also documents using an existing VoIP number. Search snippets only; Intermedia was not confirmed by name. — [Textline: Using an existing VoIP number](https://help.textline.com/en/articles/6660260-using-an-existing-voip-number)
- For Salesforce texting, third-party apps such as TextUs exist, separate from Unite for Salesforce. — [TextUs + Salesforce](https://textus.com/integrations/salesforce)

### Inferences
- The fact that MessageDesk names Intermedia Unite as a source number, and that Intermedia has a written process for handing SMS routing to another provider, is indirect evidence that Intermedia itself offers no programmatic texting. It is not proof.
- Using hosted SMS has trade-offs: the Unite app stops sending and receiving texts on that number, both 10DLC/TCR registration and the LOA move to the new provider, and porting voice later may pull the texting back.

### Gaps
- No vendor was found that keeps texting inside the Unite app and also exposes an API, for example a bridge that writes into Unite conversations.
- I did not confirm directly with Intermedia whether it releases SMS routing for numbers already enabled for Unite SMS. The overview article implies it does.
