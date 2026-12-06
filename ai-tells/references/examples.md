<!-- ai-tells: ignore-file -->

# Before and after

Each rewrite is shorter and carries more information. Where the original had no facts, the rewrite needs facts from the author. Ask for them instead of inventing them.

## Commit message

Before:
```
Enhanced error handling to ensure robust and seamless user experience

Refactored the upload logic, streamlining the flow while preserving existing
functionality. This change underscores our commitment to reliability.
```

After:
```
Retry failed uploads up to 3 times

Uploads on mobile networks failed on the first dropped packet. The client now
retries with backoff (1 s, 2 s, 4 s) before showing an error.
```

## PR description

Before:
> This PR introduces a comprehensive overhaul of the settings page, delivering a more intuitive, accessible, and modern experience. Key improvements include: **Performance:** faster loading. **Accessibility:** enhanced support. Overall, these changes represent a significant step forward.

After:
> Settings now load in one request instead of six (1.2 s → 0.3 s on a cold start). All inputs have labels, and the page passes axe with no violations.
>
> Test: open Settings with the network throttled to Slow 3G.

## README opening

Before:
> ## 🚀 Welcome To DataSync
> DataSync is not just a sync tool — it's a powerful, flexible, and reliable solution that empowers teams to seamlessly manage their data across the evolving cloud landscape.

After:
> ## DataSync
> DataSync copies a Postgres database to S3 every night and restores it with one command.

## README-Einleitung (Deutsch)

Vorher:
> In der heutigen schnelllebigen Welt spielt die Verwaltung von Post eine entscheidende Rolle. Postfix ist nicht nur eine App, sondern ein ganzheitlicher Begleiter für Ihren Alltag — nahtlos, intuitiv und zuverlässig.

Nachher:
> Postfix liest deine Briefe. Du fotografierst einen Brief, die App erkennt Absender, Frist und Betrag und legt ihn in der richtigen Ablage ab.

## Brief (Deutsch)

Vorher:
> Sehr geehrte Damen und Herren,
>
> ich hoffe, diese Nachricht erreicht Sie wohlbehalten. Hiermit möchte ich mich bezüglich meines Vertrags an Sie wenden, da dieser Angelegenheit für mich eine zentrale Bedeutung zukommt. Es ist mir wichtig zu betonen, dass ich stets ein zuverlässiger Kunde war.
>
> Zögern Sie nicht, mich bei Rückfragen jederzeit zu kontaktieren. Ich freue mich auf Ihre Rückmeldung und bedanke mich im Voraus für Ihre Mühe.

Nachher:
> Sehr geehrte Damen und Herren,
>
> hiermit kündige ich meinen Vertrag 4711-22 fristgerecht zum 31. März 2027. Bitte bestätigen Sie mir die Kündigung schriftlich.
>
> Mit freundlichen Grüßen

## UI copy

| Before | After |
| --- | --- |
| Unlock the full potential of your workspace | Invite your team |
| Oops! Something went wrong. Please try again later. | Couldn't save: the file is larger than 10 MB. |
| Entdecke die vielfältigen Möglichkeiten | Vorlagen ansehen |
| Ihre Daten sind bei uns in sicheren Händen. | Ihre Briefe liegen verschlüsselt auf Servern in Frankfurt. |

## Hedging

Before:
> While specific details about the release date are limited, it is important to note that the feature is likely to arrive soon, based on available information.

After:
> The release date isn't announced yet.
