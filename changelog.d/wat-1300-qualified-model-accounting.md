Fix CLI cost and context accounting for registered provider-qualified model IDs
containing colons, including fine-tuned models. Live and cumulative costs,
context usage, and nested-agent costs use the complete ID for registry lookups.
