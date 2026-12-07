# UCITEM SDKs

Official client libraries for the [UCITEM](https://ucitem.com) payments API v1. Every
library has no or one dependency, the same resources and errors, and verifies webhooks.

| Language | Install | Guide |
| --- | --- | --- |
| Python ≥ 3.10 | `pip install ucitem` | [python](https://ucitem.com/en/docs/python/) |
| Node.js ≥ 18 | `npm install ucitem` | [node](https://ucitem.com/en/docs/node/) |
| PHP ≥ 8.1 | `composer require ucitem/ucitem` | [php](https://ucitem.com/en/docs/php/) |
| Go ≥ 1.21 | `go get ucitem.com/ucitem-go` | [go](https://ucitem.com/en/docs/go/) |
| Java ≥ 11 / Kotlin | `com.ucitem:ucitem:0.1.0` | [java](https://ucitem.com/en/docs/java/) |
| .NET (netstandard2.0) | `dotnet add package Ucitem` | [dotnet](https://ucitem.com/en/docs/dotnet/) |

The secret key stays on your server. Every library is checked by one shared contract suite
against a real UCITEM server before a release; releases are published from this repository
by GitHub Actions (`.github/workflows/release.yml`) with signed provenance where the
registry supports it.

Security issues: see [SECURITY.md](SECURITY.md).
