Reject empty speech audio before writing a file or stdout, with a failing exit
code and an error suggesting a retry or a different speech model. Nonempty
audio output retains its existing behavior.
