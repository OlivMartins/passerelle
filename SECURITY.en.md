# Security policy

[Version française](SECURITY.md)

## Maintained versions

| Version | Security fixes |
|---|---|
| 1.18.x | Yes |
| < 1.13 | No: upgrade to 1.13 |

## Reporting a vulnerability

Please do not open a public issue for a security flaw.

Use the private reporting of GitHub: the **Security** tab of the repository, then **Report a vulnerability**. Only the maintainers can see the report.

To help us act quickly, please give:

- the version of Passerelle and how you use it (standalone interface, systemd service, API, CLI);
- the configuration concerned, without any real secret;
- the steps to reproduce and the impact you observed.

The fix is published in a new version, with a security advisory. The reporter is credited there if they wish.

## Scope

This covers the `passerelle` binary, the web interface, the REST API, the command line, the systemd unit and the installation script provided in this repository.

The generated Vector configurations and SQL queries must be read before any production use. The installation guide, [docs/INSTALL.en.md](docs/INSTALL.en.md), describes the hardening in place.
