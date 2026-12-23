# Shared answers and first-time Duet guidance

Duet now has a separate answer composer. Drafts remain private until Send answer is pressed. Both partners see the sent answers for the current card. The composer also accepts a description of an action taken. Private prompts still require Reveal. Finish round is labelled as an action that finishes the round for both players.

New guidance explains joining, readiness, sending and finishing. Hosting uses the server's can_host entitlement so trial access is supported. Existing twelve-second polling and Realtime updates carry answers; delayed polling is the fallback when Realtime is unavailable.

## Rollout order

1. Apply `supabase/duet-answers.sql` once to the Kama Supabase project.
2. Deploy `supabase/paystack-setup/duet.ts` as the `duet` function. It is based on the currently deployed payment-aware bundle and preserves checkout handling. The function validates user sessions itself; preserve its existing gateway JWT setting.
3. Deploy `game.html`, `duet.js` and `duet.css` through the app's current web build. The root source was found on `kama-2.0-paystack`; verify the actual production hosting source before deployment. Do not merge this source branch into the README-only main branch as a deployment shortcut.
4. Verify with two signed-in test accounts: join, both ready, send answers from both devices, reconnect, draw a new card, and confirm that unsent drafts/private prompts are not shared.

Only the current round's answers are retained. A new card or closing the room clears them. This is not a chat history feature. The existing 24-hour room expiry and access controls remain in force.

## Validation

`node --test tests/duet-client.test.cjs tests/duet-server.test.mjs tests/duet-interface.test.cjs`

21 tests passed, including authenticated sender routing, input limits, host/guest answer visibility, reconnects, draft retention and rendering untrusted text as text. The SQL migration and `tests/duet-answers.sql` passed in a BEGIN/ROLLBACK transaction against the project, leaving no schema or fixture data behind. Browser layout and two-device live testing remain deployment checks.
