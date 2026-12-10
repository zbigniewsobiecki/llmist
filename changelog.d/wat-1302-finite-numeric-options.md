Reject non-finite numeric CLI options, including exponent overflow such as
`agent --budget 1e9999`, with a labeled validation error. Finite values such as
`--budget 0.25` retain their existing integer and minimum/maximum constraints.
