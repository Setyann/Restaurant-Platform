# Security notes (MVP)

## Closed
- Prices, totals and order numbers are calculated in the database (`place_order`).
- Guests reach only their own order, by a secret returned once at creation (stored as a hash).
- Menu, staff and table changes by the owner require a 2FA session (aal2) while `require_mfa` is on.
- Sign-up is disabled: accounts are created by the platform administrator.
- Helper functions used by RLS policies are not callable by `anon`.
- `search_path` is set on all functions; the cleanup function is called only by pg_cron.

## Accepted risks (MVP)
- Guest RPC functions (`place_order`, `get_guest_order`, `guest_cancel_order`, `submit_reviews`) are callable without an account. Protection: order secret and table QR token.
- Owner and staff RPC functions are callable by signed-in users; each checks the role inside the function.
- Leaked password protection is not available on the Free plan. Mitigation: minimum password length 12; passwords are issued by the administrator.
- Captcha is off until it is wired into the login forms.

## Manual Supabase settings (not in SQL)
- Authentication -> Sign In / Providers: sign-ups OFF, anonymous sign-ins OFF, confirm email ON.
- Attack Protection: Captcha OFF (MVP).
- Email provider: minimum password length 12.

## Before the first real restaurant
- Run `supabase/schema_v1.sql` on a test project and go through: guest order, staff statuses, guest cancel, review, owner publish.
- Review the Security Advisor after each schema change.