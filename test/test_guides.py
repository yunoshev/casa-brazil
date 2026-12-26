"""The buyer-guide loader: reviewed copy bound to its sources, or a failed build."""

import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from proto_build import GUIDE_TOKENS, GUIDES, load_guides


def lang(pt, en=None, ru=None):
    return {"pt": pt, "en": en or pt, "ru": ru or pt}


SOURCE = {
    "id": "ctn",
    "label": lang("CTN, art. 130"),
    "url": "https://www.planalto.gov.br/ccivil_03/leis/l5172compilado.htm",
    "observed_at": "2026-12-26",
}


def guide(gid="dividas", slug="dividas-de-condominio-e-iptu-em-leilao"):
    section = {
        "h2": lang("Seção"),
        "body": lang(["Na lista em {list_date}: {caixa_n} imóveis ([CTN, art. 130](ctn))."]),
    }
    return {
        "id": gid,
        "slug": slug,
        "reviewed_at": "2026-12-26",
        "title": lang("Dívidas em leilão: quem paga?"),
        "description": lang("Quem paga IPTU e condomínio em leilão."),
        "h1": lang("Dívidas de condomínio e IPTU em leilão"),
        "lede": lang("Duas perguntas decidem a resposta."),
        "teaser": lang("Imposto ou condomínio, judicial ou banco."),
        "sections": [copy.deepcopy(section) for _ in range(3)],
        "faq": [{"q": lang("Pergunta?"), "a": lang("Resposta ([fonte](ctn)).")}] * 2,
        "sources": [dict(SOURCE)],
    }


class GuidesTest(unittest.TestCase):
    def load(self, *guides):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "guides.json"
            path.write_text(json.dumps({"schema": "guides-v1", "guides": list(guides)}))
            return load_guides(path)

    def rejects(self, *guides):
        with self.assertRaises(ValueError):
            self.load(*guides)

    def test_the_shipped_guides_load(self):
        loaded = load_guides(GUIDES)
        self.assertEqual(
            [g["slug"] for g in loaded],
            [
                "como-comprar-imovel-da-caixa-em-leilao",
                "dividas-de-condominio-e-iptu-em-leilao",
                "imovel-ocupado-em-leilao",
            ],
        )
        for g in loaded:
            self.assertTrue(g["sources"])
            self.assertTrue(all(s["url"].startswith("https://") for s in g["sources"]))
            self.assertGreaterEqual(len(g["faq"]), 2)

    def test_a_valid_guide_loads_whole(self):
        loaded = self.load(guide())[0]
        self.assertEqual(loaded["sources"][0]["id"], "ctn")
        self.assertFalse(loaded["sections"][0]["steps"])
        self.assertIsNone(loaded["sections"][0]["block"])

    def test_the_absent_file_publishes_no_guides(self):
        self.assertEqual(load_guides(Path("/nonexistent/guides.json")), [])

    def test_a_figure_the_page_cannot_compute_fails_the_build(self):
        bad = guide()
        bad["sections"][0]["body"] = lang(["{invented_figure} imóveis"])
        self.assertNotIn("invented_figure", GUIDE_TOKENS)
        self.rejects(bad)

    def test_a_translation_that_drops_a_figure_or_a_citation_fails(self):
        dropped = guide()
        dropped["sections"][0]["body"]["en"] = ["{caixa_n} properties in the list."]
        self.rejects(dropped)
        uncited = guide()
        uncited["faq"][0] = {"q": lang("Q?"), "a": lang("Resposta ([fonte](ctn)).", "Answer.")}
        self.rejects(uncited)

    def test_a_citation_must_name_a_listed_source_or_another_guide(self):
        unknown = guide()
        unknown["sections"][1]["body"] = lang(["Texto ([lei](lei-9999))."])
        self.rejects(unknown)
        self_link = guide()
        self_link["sections"][1]["body"] = lang(["Veja [este guia](@dividas)."])
        self.rejects(self_link)
        other = guide()
        other["sections"][1]["body"] = lang(["Veja [o outro guia](@ocupado) e [o estudo](@study)."])
        self.assertEqual(len(self.load(other, guide("ocupado", "imovel-ocupado-em-leilao"))), 2)

    def test_a_broken_link_or_markup_fails(self):
        broken = guide()
        broken["sections"][1]["body"] = lang(["Texto [CTN](ctn sem parêntese."])
        self.rejects(broken)
        markup = guide()
        markup["lede"] = lang("<b>negrito</b>")
        self.rejects(markup)

    def test_the_head_carries_no_figures_and_fits_the_snippet(self):
        token = guide()
        token["title"] = lang("{caixa_n} imóveis da Caixa")
        self.rejects(token)
        long_title = guide()
        long_title["title"] = lang("x" * 71)
        self.rejects(long_title)

    def test_a_source_seen_after_the_review_or_over_http_fails(self):
        late = guide()
        late["sources"] = [dict(SOURCE, observed_at="2026-12-27")]
        self.rejects(late)
        plain = guide()
        plain["sources"] = [dict(SOURCE, url="http://www.planalto.gov.br/ccivil_03/leis/l5172.htm")]
        self.rejects(plain)

    def test_every_language_is_required(self):
        missing = guide()
        del missing["h1"]["ru"]
        self.rejects(missing)

    def test_duplicate_slugs_fail(self):
        self.rejects(guide(), guide("outro", "dividas-de-condominio-e-iptu-em-leilao"))


if __name__ == "__main__":
    unittest.main()
