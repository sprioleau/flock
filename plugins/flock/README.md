# Flock plugin for Claude Code and Codex

[Flock](https://flockto.email) is an email design canvas that you and your agent edit together. This plugin connects your agent to Flock's MCP server and adds three skills that teach it how to use it well:

- **flock-email-campaign:** turn a brief and a web page into one to three on-brand drafts that use the page's real copy, then iterate on the one you like.
- **flock-lifecycle-flows:** plan and build welcome, launch, re-engagement and abandoned-cart sequences.
- **flock-email-review:** check a draft against a quality bar, run Flock's persona review and work through comments.

Every draft comes back with a screenshot and a private preview link, so you can see the email even from a terminal. Open the draft in the Flock editor and it updates live while your agent works.

## Install

### Claude Code

```bash
claude plugin marketplace add sprioleau/flock
claude plugin install flock-email@flock
```

### Codex

```bash
codex plugin marketplace add sprioleau/flock
codex plugin add flock-email@flock
```

In the ChatGPT desktop app you can instead open the Plugins Directory, choose the Flock marketplace and install **Flock**.

## Sign in

The first time your agent calls a Flock tool, your client opens a browser window to sign in to Flock and approve access (OAuth). Nothing to paste. To disconnect an app later, visit [flockto.email/mcp/connect](https://flockto.email/mcp/connect).

## What data goes to Flock

The plugin talks only to `https://flockto.email/api/mcp`. Flock receives what the agent sends to its tools: website and page URLs to read, the copy and layout of your drafts, images you upload or ask it to generate, comments and review requests. Flock stores your brand kits, emails, drafts, images and their history in your account. Test emails go only to your own signed-in address. Image generation, persona reviews and paid flow runs spend Flock credits; the agent asks before each one.

## Support

Report problems at [github.com/sprioleau/flock/issues](https://github.com/sprioleau/flock/issues).
