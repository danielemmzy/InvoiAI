import re

p = 'src/lib/batchHandoff.ts'
s = open(p).read()

# Always say "ready for AP matching": `prepare` makes fields available to matching, and only the AP
# workflow itself admits an invoice.
s = s.replace(
    '''  const queued = counts.queued ?? 0;
  const notAdmitted = counts.not_admitted ?? 0;
  // "Handed to AP matching" is only claimed when the whole run was clean; a run that also queued or
  // cleared documents reports what the confirmed ones actually are — ready for matching.
  const success = counts.confirmed
    ? `${plural(counts.confirmed)} ${queued || notAdmitted ? "ready for" : "handed to"} AP matching.`
    : null;''',
    '''  const queued = counts.queued ?? 0;
  const notAdmitted = counts.not_admitted ?? 0;
  const success = counts.confirmed ? `${plural(counts.confirmed)} ready for AP matching.` : null;''')

s = s.replace(
    '/** Honest one-line summary of a hand-off run; never reports an uncertain result as success. */',
    '''/**
 * Honest one-line summary of a hand-off run; never reports an uncertain result as success.
 *
 * The success line says "ready for AP matching", never "handed to AP matching": `prepare` makes the
 * structured fields available to matching, and only the AP workflow itself admits an invoice.
 */''')

open(p, 'w').write(s)

t = 'src/lib/batchHandoff.test.ts'
u = open(t).read()
u = u.replace('success: "2 documents handed to AP matching."', 'success: "2 documents ready for AP matching."')
u = u.replace('assert.equal(mixed.success, "1 document handed to AP matching.");', 'assert.equal(mixed.success, "1 document ready for AP matching.");')
open(t, 'w').write(u)
print('done')
