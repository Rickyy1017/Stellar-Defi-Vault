import unittest
from issue_checks import reference, matches


class Checks(unittest.TestCase):
    def test_reference(self):
        pr = {"labels": [], "user": {"login": "Ada"}}
        issue = {"state": "open", "assignees": []}
        for verb in ("Closes", "fixes", "Resolves"):
            reference(dict(pr, body=verb + " #42"), lambda n: issue)
        reference(dict(pr, labels=[{"name": "no-issue"}]), lambda n: self.fail())
        for body in ("", "See #42", "<!-- Closes #42 -->", "`Fixes #42`"):
            with self.assertRaisesRegex(ValueError, "Closes"):
                reference(dict(pr, body=body), lambda n: issue)
        pr["body"] = "Closes #42"
        reference(pr, lambda n: dict(issue, assignees=[{"login": "ada"}]))
        for update in ({"state": "closed"}, {"pull_request": {}}, {"assignees": [{"login": "Bob"}]}):
            with self.assertRaises(ValueError):
                reference(pr, lambda n: dict(issue, **update))

    def test_matching(self):
        draft = {"number": 1, "title": "Fix vault fees", "body": "## Summary\nFee calculation"}
        others = [dict(draft, number=i, title="Vault fees: fix!") for i in range(1, 7)]
        others[1].update(state="closed", closed_at="2000-01-01")
        others[2].update(pull_request={})
        others[3].update(state="closed", closed_at="2099-01-01")
        self.assertEqual([n for _, n in matches(draft, others, .8)], [4, 5, 6])
        self.assertEqual(len(matches(draft, others + [dict(draft, number=7)], .8)), 3)
        self.assertFalse(matches(draft, [dict(draft, number=8, body="different")], .9))

if __name__ == "__main__":
    unittest.main()
