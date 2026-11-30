"""Equivalent of the public sitemap-freshness regression check."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
from seo import page_fingerprint, sitemap_documents, stable_page_dates


class SitemapFreshnessTests(unittest.TestCase):
    def test_unknown_source_date_omits_lastmod_from_all_documents(self):
        docs = sitemap_documents({"/cidade/": True}, "https://precodemartelo.com", None)
        self.assertNotIn("lastmod", docs["sitemap-areas.xml"])
        self.assertNotIn("lastmod", docs["sitemap.xml"])

    def test_source_date_is_escaped_and_not_build_time(self):
        docs = sitemap_documents({"/cidade/": True}, "https://precodemartelo.com", "2026-09-14")
        self.assertIn("https://precodemartelo.com/cidade/", docs["sitemap-areas.xml"])
        self.assertIn("<lastmod>2026-09-14</lastmod>", docs["sitemap.xml"])

    def test_route_date_can_date_one_page_without_dating_the_index(self):
        docs = sitemap_documents(
            {"/cidade/": True},
            "https://precodemartelo.com",
            None,
            route_dates={"/cidade/": "2026-09-14"},
        )
        self.assertIn("<lastmod>2026-09-14</lastmod>", docs["sitemap-areas.xml"])
        self.assertNotIn("lastmod", docs["sitemap.xml"])


class StablePageDatesTests(unittest.TestCase):
    """30 Nov 2026: 5,966 of 7,720 lots claimed the last import day as lastmod."""

    def test_observation_day_alone_does_not_change_the_fingerprint(self):
        a = "<p>Na lista da Caixa em 2026-11-28</p><p>lance R$ 85.687</p>"
        b = "<p>Na lista da Caixa em 2026-11-30</p><p>lance R$ 85.687</p>"
        c = "<p>Na lista da Caixa em 2026-11-30</p><p>lance R$ 79.000</p>"
        self.assertEqual(page_fingerprint(a), page_fingerprint(b))
        self.assertNotEqual(page_fingerprint(b), page_fingerprint(c))

    def test_unchanged_page_keeps_its_day_and_changed_page_gets_today(self):
        prev = {
            "schema": "page-dates-v1",
            "pages": {"/a/": {"h": "x1", "d": "2026-10-01"}, "/b/": {"h": "y1", "d": "2026-10-01"}},
        }
        dates, manifest = stable_page_dates(
            {"/a/": "x1", "/b/": "y2", "/c/": "z1"}, prev, {"/a/": "2026-11-28"}, "2026-11-30"
        )
        self.assertEqual(dates, {"/a/": "2026-10-01", "/b/": "2026-11-30", "/c/": "2026-11-30"})
        self.assertEqual(manifest["pages"]["/b/"], {"h": "y2", "d": "2026-11-30"})

    def test_first_build_uses_event_dates_and_keeps_undated_pages_undated(self):
        dates, manifest = stable_page_dates(
            {"/a/": "x1", "/b/": "y1"}, None, {"/a/": "2026-09-12"}, "2026-11-30"
        )
        self.assertEqual(dates, {"/a/": "2026-09-12"})
        again, _ = stable_page_dates({"/a/": "x1", "/b/": "y1"}, manifest, {}, "2026-11-30")
        self.assertEqual(again, {"/a/": "2026-09-12"}, "an unchanged undated page stays undated")


if __name__ == "__main__":
    unittest.main()
