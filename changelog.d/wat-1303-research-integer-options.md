Reject malformed `deep-research --timeout` and `--max-tool-calls` values before
starting a job, instead of silently accepting numeric prefixes such as `30sec`
and `1.5`. Positive decimal integers, timeout units in seconds, and resume and
cancel behavior remain unchanged.
