# Intermedia support, product, legal and partner documentation on programmatic SMS/MMS from Unite numbers (incl. Company Messaging)

Research date: 2026-12-03. Each claim carries a URL. "Last updated" dates are the ones the support pages showed when fetched.

## Q1: Does the Intermedia support KB (or the FAQ/legal docs) document any API, automation or email-to-SMS for Unite SMS or Company Messaging?

### Takeaway
No. Every Intermedia document reviewed describes Unite SMS and Company Messaging as person-to-person texting sent by humans in the Unite desktop and mobile apps (and the Unite app embedded in Teams). None of them documents an API, webhook, email-to-SMS gateway or auto-reply for Unite or Company Messaging numbers. For automated or bulk sending, the docs point to two routes: register The Campaign Registry (TCR) A2P 10DLC campaigns through Intermedia Support, or use Intermedia Contact Center.

### Cited Findings
- Company Messaging FAQ (©2023): "Company Messaging groups of one or more users can respond/send messages from that main business phone number through the Unite® desktop and mobile apps." It is an account-level add-on, and group members must be on Unite Pro, Enterprise or With Teams licenses. — [Customer Company Messaging FAQ PDF](https://www.intermedia.com/wp-content/themes/intermedia-website/assets/pdf/455000_dir_company_messaging_faqs.pdf)
- FAQ limits: fair use of "a maximum of 1,000 outbound messages per assigned number, per month". Overage is not charged at first, but Intermedia "reserves the right to begin charging". There is also "a limit of 200 messages per user, per day and a limit of 500 messages per account, per day". Service is US and Canada only. MMS files are limited to 0.8 MB. Toll-free numbers are SMS-only and need a Verified Sender form. — [FAQ PDF](https://www.intermedia.com/wp-content/themes/intermedia-website/assets/pdf/455000_dir_company_messaging_faqs.pdf)
- The FAQ says standard Unite texting from a user's own number "is considered person-to-person texting". Both standard SMS and Company Messaging are bound by the SMS Acceptable Use Policy. — [FAQ PDF](https://www.intermedia.com/wp-content/themes/intermedia-website/assets/pdf/455000_dir_company_messaging_faqs.pdf)
- Acceptable Use Policy v2.3, effective June 12, 2023, "Special Terms Applicable to SMS/Company Messaging":
  - Texting is sent "through the Intermedia Unite® Desktop and Mobile application to and from U.S., Puerto Rican and Canadian numbers."
  - The service is "designed and provisioned only for person-to-person messaging (that is, two-way messaging whereby nearly all messages that You send out receive a reply)" and is "not intended to be used for broad-based outbound campaigns."
  - For broad-based outbound use ("bulk sales/marketing communications, collections efforts, billing/delivery notifications or alerts, appointment notices and reminders, etc."), you must "(a) confirm ... Your account has been registered, through Intermedia's Support team, with The Campaign Registry ... or (b) use Intermedia's Contact Center solution to send bulk outbound SMS messages."
  - If you don't comply, Intermedia may "block all of Your SMS messages, terminate Your Intermedia Services, terminate Your Intermedia account."
  - The general AUP terms also prohibit "sending unsolicited, bulk and/or junk ... SMS messages" and "circumventing any aspect of the Services."
  - [Intermedia AUP PDF](https://www.intermedia.com/wp-content/themes/intermedia-website/assets/pdf/legal/AcceptableUsePolicy.pdf). Linked from [intermedia.com/legal](https://www.intermedia.com/legal). The lowercase-filename URL returns 404.
- KB 16843, "Intermedia Unite: SMS Feature Overview" (last updated 10/21/2026):
  - "SMS can be sent from Mobile or Desktop applications."
  - The service is for "Person-to-Person (P2P) consumer messaging."
  - "Use the Contact Center solution to send bulk outbound SMS messages."
  - P2P limits: up to 669 characters per message and "200 messages/day/DID up to max of 500 messages/day/account". Low-volume campaigns: "No more than 75 messages per hour".
  - US, Puerto Rico and Canada only. No API is mentioned.
  - [KB 16843](https://support.intermedia.com/app/articles/detail/a_id/16843)
- KB 28505, "FAQ: Intermedia Unite SMS Guidelines and Campaign Registration for Bulk Texting" (last updated 10/21/2026):
  - Unite SMS is "designed and provisioned for Person-to-Person (P2P) messaging."
  - A2P/bulk means outbound traffic where "the ratio of inbound messages is lower than 45%", and those businesses "are required to register with The Campaign Registry."
  - Unregistered bulk sending: "we will immediately deactivate your SMS account for text messaging until those numbers are registered."
  - Registration "can take up to three weeks" and may interrupt messaging.
  - Marketing and informational campaigns must be registered separately. A frequency of 1–20 messages is recommended.
  - Registered A2P limits: up to 1038 characters, and 200 messages/day/DID up to 2000/day/account. "messaging is paused once the daily limit is reached."
  - STOP/START handling applies to A2P-registered numbers.
  - Dates referenced: the FCC zero-tolerance policy effective March 26, 2024, and the Auth+ 2.0 expansion effective January 21, 2027.
  - No API and no Contact Center mention.
  - [KB 28505](https://support.intermedia.com/app/articles/detail/a_id/28505)
- KB 26051, "Intermedia Unite Company Messaging (Admin Guide)" (last updated 08/10/2026):
  - Setup is in HostPilot. Company Messaging can be assigned to an Auto Attendant or Hunt Group number, and "External users will receive an SMS sent from the Company number."
  - It does not mention an API, automation, auto-reply or integrations.
  - It states the fair use as "1000 messages per number (equivalent to a group) per day." This conflicts with the FAQ PDF, which says per month.
  - [KB 26051](https://support.intermedia.com/app/articles/detail/a_id/26051)
- KB 33147, "Send Email As SMS/MMS To A Mobile Phone" (last updated 05/15/2026): this describes the generic carrier email gateway (e.g., an email to 10-digit number @ the carrier's gateway domain). It names no product and does not send from a Unite number. It warns that "some carriers may block or limit email-to-SMS messages." — [KB 33147](https://support.intermedia.com/app/articles/detail/a_id/33147)
- None of the 20 article titles on page 1 of the KB "SMS" search is about an API for Unite SMS. The SMS-related automation articles are all Contact Center ones (campaigns, DyNote, SMS-to-chat auto reply, Twilio integration). — [KB search "SMS"](https://support.intermedia.com/app/articles/list/kw/SMS)
- The Company Messaging product page markets "automated workflows to send the right message at the right time" and "mass texting to your opt-in contact lists". It gives no mechanism, API or integration detail. It lists limits of 200/user/day, 500/account/day and 1,000 outbound per number or group per month, US/Canada only. — [Company Messaging product page](https://www.intermedia.com/products/company-messaging)

### Inferences
- Intermedia's documentation offers no supported, documented way for a bot to send from a Unite DID or a Company Messaging number. The legal text explicitly ties texting to the Unite apps.
- Automating the Unite app itself (UI scripting, or reverse-engineering its private endpoints) would likely conflict with the AUP clause against "circumventing any aspect of the Services". Automated one-way traffic such as reminders or alerts would also be A2P, which requires TCR registration or else risks SMS deactivation.
- The product page's "automated workflows" wording is marketing copy. No support article backs it up with a Unite/Company Messaging automation feature. It may refer to the Contact Center or to manual workflows.
- Email-to-SMS (KB 33147) is the carrier gateway, not a Unite feature. Messages would come from an email address or carrier shortcode, not the business number, and carriers increasingly block this path.

### Gaps
- I did not read KB 25609 ("Company Messaging") or KB 27020 (troubleshooting) in full.
- The Unite product schedule at intermedia.com/legal (referenced for overage terms) was not located or read.
- The conflict on the limit (1,000/number/month in the FAQ and product page vs 1,000/number/day in admin guide KB 26051) is unresolved. The FAQ and product page agree with each other.

## Q2: Does Intermedia Contact Center offer an SMS/digital channel, and can it be driven by API?

### Takeaway
Yes, Contact Center has SMS. Its SMS runs on Twilio numbers that the customer subscribes to and pays Twilio for, not on Unite numbers. It supports inbound SMS-to-chat, scheduled and CSV-driven outbound SMS campaigns (DyNote), auto-replies and, since June 2026, SMS flows in Flow Studio. Intermedia's "Extend" Contact Center API is marketed for omnichannel outreach "(voice, SMS, and e-mail)". The support articles found describe result callbacks, but no documented SMS-send endpoint.

### Cited Findings
- The Extend API platform lists Voice, Meeting, Analytics, Address Book and Contact Center APIs. Only the Contact Center API mentions SMS: outreach for appointment reminders, surveys and marketing "via omni-channel (voice, SMS, and e-mail) from within any ecosystem." The page does not mention any Unite SMS API. — [Intermedia Extend API page](https://www.intermedia.com/integrations/apis)
- Extend API launch press release (June 2021, date per search snippet): [Press release](https://www.intermedia.com/press-release/intermedia-releases-extend-api-platform-expanding-integration-of-award-winning-communications-capabilities-to-business-applications)
- Contact Center Inbound SMS to Chat "requires a subscription to an SMS enabled number from Twilio that is pointed to the Cloud Contact Center service". Twilio bills the number and usage directly, and setup uses a webhook URL entered in the Twilio console. — [KB 18290](https://support.intermedia.com/app/articles/detail/a_id/18290/~/contact-center-inbound-sms-to-chat) (via search summary; page not fetched in full)
- KB 33622, "Contact Center: Dynamic Notifications" (last updated 11/05/2026):
  - DyNote is "a tool for managing campaigns that communicate with customers on schedules you define" over SMS, email, TTS or voice. It supports active periods, delivery windows, CSV bulk import and agent-added contacts.
  - SMS messages can be up to 1,600 characters, and "Twilio SMS outbound processing can process eight SMS messages concurrently."
  - "An existing SMS number is required for the From SMS Number field," managed under Twilio Settings / Manage SMS.
  - Campaign results and SMS acknowledgements can be posted to an endpoint URL or web service (outbound callbacks). The article documents no inbound send API.
  - [KB 33622](https://support.intermedia.com/app/articles/detail/a_id/33622)
- Other Contact Center SMS articles in the KB: "Contact Center: Configuring an SMS Campaign" (33530), "Contact Center SMS Campaigns" (18943), "Contact Center: Twilio Integration" (32622), "Contact Center - Admin Portal: Manage SMS" (18063), and SMS-to-chat auto-reply for closed queues (18315, 18564). — [KB search "SMS"](https://support.intermedia.com/app/articles/list/kw/SMS) (titles only; not fetched)
- Contact Center release notes, June 23, 2026: "Omnichannel Orchestration – Email, SMS & WhatsApp Messaging Flows" in Flow Studio. SMS numbers must be pointed to new flows. — [Contact Center release notes](https://support.intermedia.com/app/release_notes/detail/a_id/27697) (via search summary)
- The AUP itself names Contact Center as the sanctioned path for "bulk outbound SMS messages". — [AUP](https://www.intermedia.com/wp-content/themes/intermedia-website/assets/pdf/legal/AcceptableUsePolicy.pdf)

### Inferences
- Contact Center is a separate paid product. Its SMS sender is a Twilio number, so using it would not send from the existing Unite or Company Messaging main number unless that number were ported or hosted on Twilio. That last point is my inference and is not documented.
- For a small business bot, the Contact Center route means a Contact Center subscription, a Twilio account and its costs, and campaign-style sending. That is effectively the same as using Twilio directly, but with more overhead.

### Gaps
- The Contact Center REST API's SMS endpoints are not specified in the docs I read. Another researcher, covering the API docs, should confirm whether a send-SMS endpoint exists.
- I did not confirm whether Contact Center can use an Intermedia-provided number for SMS rather than a Twilio one.

## Q3: Do release notes, what's-new posts or blog posts (2023–2026) announce an SMS API, texting automation, auto-reply or AI texting?

### Takeaway
I found no announcement of a Unite or Company Messaging SMS API or auto-reply. The 2026 announcements are:
- SMS/MMS in the Unite app embedded in Teams mobile (March 2026).
- SMS/WhatsApp flows in Contact Center Flow Studio (June 2026).
- A "Coming Soon" AI Receptionist ability to text a scheduling link to callers.

### Cited Findings
- Unified Communications release notes, March 24, 2026: the Intermedia Unite embedded app in Microsoft Teams mobile now supports SMS and MMS, provided SMS is enabled on the account. US and Canada only. — [UC release notes](https://support.intermedia.com/app/release_notes/detail/a_id/27696) (via search summary)
- Unite for Teams lets users send company or individual SMS from Unite within Teams without a Teams Phone license. This is still human texting inside the app. — [Unite for Teams Advanced](https://www.intermedia.com/products/teams/phone-sms); [Unite–Teams integration](https://www.intermedia.com/integration/unite-for-microsoft-teams)
- AI Receptionist page: under "(COMING SOON)", it "Recognizes when a caller wants to book and sends a configured scheduling link by SMS" and "Confirms the caller's phone number before sending the scheduling link." The page says AI Receptionist has "the same core capabilities in both Intermedia Unite and Intermedia Contact Center." Nothing describes inbound SMS answering or a developer-controllable texting API. — [AI Receptionist](https://www.intermedia.com/products/ai-agent-receptionist)
- Intermedia's AI overview page reportedly still listed AI Receptionist as "(coming soon)", so sources conflict on availability. — [Intermedia AI](https://www.intermedia.com/products/ai) (via search summary)
- The Company Messaging launch blog exists but gives no API details. — [Introducing Company Messaging (blog)](https://blog.intermedia.com/introducing-company-messaging-business-texting-that-elevates-customers-experiences/) (not fetched in full)

### Inferences
- The only planned "automated" texting from Unite is a narrow AI Receptionist action (sending a scheduling link during a call). It is not a general-purpose send API and would not let an external bot send arbitrary texts.

### Gaps
- I did not read the full UC release-notes history for 2023–2025, only the 2026 items surfaced by search. I also didn't check the archived Unite release notes (KB 16068).

## Q4: Do partner/reseller materials (white-label Unite) mention SMS APIs?

### Takeaway
I found nothing. My searches did not surface any partner, reseller or white-label Unite material describing an SMS API.

### Cited Findings
- A reseller help desk (HIV Alliance Freshdesk) describes sending SMS from a work number via the Unite desktop and mobile apps, not the phone's native app. No API is mentioned. — [Freshdesk article](https://hivalliance.freshdesk.com/support/solutions/articles/151000228827-how-do-i-send-a-text-message-sms-from-my-work-number) (via search snippet)
- SoftwareOne lists "Intermedia Unite Company Text Messaging" as a resold SKU. — [SoftwareOne listing](https://platform.softwareone.com/product/intermedia-unite-company-text-messaging/PCP-1304-4081) (title only; not fetched)

### Inferences
- White-label partners resell the same Unite platform. Nothing suggests they get an SMS API that direct customers lack.

### Gaps
- The Intermedia partner portal is login-gated and was not searched. I did not do a dedicated partner/reseller search, which limits the strength of this conclusion.

## Q5: Limits that would matter for an automated bot

### Takeaway
A bot would hit hard daily and monthly caps, P2P-only provisioning (sending without a TCR campaign risks deactivation), US/Canada/PR-only delivery, and app-only sending.

### Cited Findings
- P2P (unregistered): 200 messages/day/DID and 500/day/account, up to 669 characters. — [KB 16843](https://support.intermedia.com/app/articles/detail/a_id/16843)
- Company Messaging: 1,000 outbound messages per number per month under fair use, plus 200/user/day and 500/account/day. — [FAQ PDF](https://www.intermedia.com/wp-content/themes/intermedia-website/assets/pdf/455000_dir_company_messaging_faqs.pdf); [product page](https://www.intermedia.com/products/company-messaging). The admin guide says "per day" instead: [KB 26051](https://support.intermedia.com/app/articles/detail/a_id/26051).
- Registered A2P 10DLC: 200/day/DID, up to 2000/day/account, 1038 characters. Registration takes up to 3 weeks. Unregistered bulk sending leads to immediate SMS deactivation. — [KB 28505](https://support.intermedia.com/app/articles/detail/a_id/28505)
- A2P is defined by an inbound reply ratio below 45%. — [KB 28505](https://support.intermedia.com/app/articles/detail/a_id/28505)
- Geography is US, Puerto Rico and Canada only. MMS is limited to 0.8 MB on US/Canada carriers. — [AUP](https://www.intermedia.com/wp-content/themes/intermedia-website/assets/pdf/legal/AcceptableUsePolicy.pdf); [FAQ PDF](https://www.intermedia.com/wp-content/themes/intermedia-website/assets/pdf/455000_dir_company_messaging_faqs.pdf)
- Toll-free Company Messaging is SMS-only and requires a Verified Sender Program form. — [FAQ PDF](https://www.intermedia.com/wp-content/themes/intermedia-website/assets/pdf/455000_dir_company_messaging_faqs.pdf)

### Inferences
- A scheduling-notification bot (e.g., shift reminders to staff) is one-way and would likely fall under A2P "notifications or alerts / appointment notices and reminders" in the AUP. It would need TCR registration via Intermedia Support even if a technical sending route existed. The volumes for a single learning centre would fit within the caps.

### Gaps
- I couldn't tell whether internal staff notifications (to employees rather than consumers) are treated differently under Intermedia's A2P rules. No source addresses this.
