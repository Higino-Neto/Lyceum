# Security Policy

## Supported versions

Only the latest Lyceum release receives security fixes. Desktop builds update themselves automatically; please keep auto-update on or install the [latest release](https://github.com/Higino-Neto/Lyceum/releases/latest).

| Version | Supported |
| --- | --- |
| Latest release | ✅ |
| Older releases | ❌ |
| Windows Legacy (7/8/8.1) | Best effort. It runs on Electron 22, which no longer receives Chromium security updates. |

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report them privately through [GitHub private vulnerability reporting](https://github.com/Higino-Neto/Lyceum/security/advisories/new), or by e-mail to **higino.dev@gmail.com** with "Lyceum security" in the subject.

Please include:

- the Lyceum version and platform;
- the steps to reproduce, or a proof of concept;
- the impact you expect (for example, file access, code execution, or account data exposure).

You will get an acknowledgement within 3 business days and an update on the fix within 14 days. Once a fix is released we will publish an advisory and, if you want, credit you for the report.

## Scope

In scope: the desktop and Android apps, the update channels (GitHub Releases and mobile OTA bundles), and the Supabase database rules in `config/supabase/migrations`.

Out of scope: vulnerabilities in third-party services Lyceum talks to (Google, Supabase, Open Library and others), which should be reported to those vendors, and issues that require an already-compromised device.
