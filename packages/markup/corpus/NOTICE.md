# Markup conformance corpus

Real-world HTML emails used to test that Flock markup round-trips every
document the HTML importer can produce. They are test fixtures only: never
served, rendered for users or bundled into the app.

Every source is MIT licensed. Each folder is a verbatim copy (react-email's
were rendered to HTML with their own `PreviewProps`).

| Folder | Source | Commit | License |
| --- | --- | --- | --- |
| `postmark/` | [ActiveCampaign/postmark-templates](https://github.com/ActiveCampaign/postmark-templates) `templates-inlined/*/*/content.html` | `fa73527acb4eb59cf673a54572d213e908f1515c` | MIT, Copyright (c) 2015 Wildbit |
| `react-email/` | [resend/react-email](https://github.com/resend/react-email) `apps/demo/emails` (the five themed sets; the Community folder is left out) | `1952515961956dcb5f9fa5ea7d644459f65e87b9` | MIT, Copyright 2024 Plus Five Five, Inc |
| `sendgrid/` | [sendgrid/email-templates](https://github.com/sendgrid/email-templates) | `12f459a7848761c7dba024a5431c0ce468aca82d` | MIT |
| `cerberus/` | [tedgoas/Cerberus](https://github.com/tedgoas/Cerberus) | `af3cec9dd12fbbea0c6e9a1b0bf82a0479726957` | MIT, Copyright (c) 2017 Ted Goas |
| `konsav/` | [konsav/email-templates](https://github.com/konsav/email-templates) | `f0a29dae21533af2c4737ffcb01863fc8c038046` | MIT, Copyright (c) 2016 Konstantin Savchenko |
| `mailgun/` | [mailgun/transactional-email-templates](https://github.com/mailgun/transactional-email-templates) `templates/inlined` | `e05e59e8c1e0fa7ffbacc7a165a609fd37c590b5` | MIT, Copyright (c) 2014 Mailgun |
| `leemunroe/` | [leemunroe/responsive-html-email-template](https://github.com/leemunroe/responsive-html-email-template) `email-inlined.html` | `60b5b6ddf9600e4b7d7e1ef60e5a3a8f1e56e186` | MIT, Copyright (c) 2013 Lee Munroe |

Mailchimp's email-blueprints (CC BY-SA) and mjmlio/email-templates (no
license file) were considered and left out.

The MIT License requires the copyright notice above to travel with copies:

> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions: The above copyright
> notice and this permission notice shall be included in all copies or
> substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
> WITHOUT WARRANTY OF ANY KIND.
