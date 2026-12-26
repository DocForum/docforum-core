Phase 6: users can set or clear `User.phone` and opt the current number
in or out of SMS ([issue #450](https://github.com/DocForum/docforum-core/issues/450)).
`GET`/`PATCH /auth/phone` use E.164 normalisation and `If-Match`;
`POST /notifications/sms/opt-in` and `opt-out` call the existing consent
helpers. Changing or clearing the number opts the old number out, and the
new number starts without consent. Phone values are redacted from logs.
The patient export already included `phone`. Verifying ownership of the
number by SMS code is out of scope and remains a follow-up. The Twilio
STOP webhook is unchanged: a later API opt-in still records consent,
matching the current webhook behaviour.
