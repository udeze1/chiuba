import { Router } from "express";
import { buildAppleAppSiteAssociation, buildAssetLinks, inviteRedirectTarget, loadLinkPlatformConfig } from "../lib/inviteRouting";

// ── Public, unauthenticated, no database ─────────────────────────────────────
//
// These are the only things chiuba.com needs from the backend for invitation links (see lib/inviteRouting.ts):
//   GET /invite/:token                                  a redirect to the right store listing when the app did not take the link
//   GET /.well-known/apple-app-site-association         iOS Universal Links association
//   GET /.well-known/assetlinks.json                    Android App Links association
// chiuba.com must route exactly these paths to this server (everything else on the domain is the website). Nothing here shows a page.
// The invitation token is never logged (the request logger redacts it), never stored, and never validated here: the app redeems it
// on the server after the person signs in, where the group, expiry and use checks all happen.

const router = Router();

router.get("/invite/:token", (req, res) => {
  const target = inviteRedirectTarget({ userAgent: req.get("user-agent"), token: req.params.token, config: loadLinkPlatformConfig() });
  // A bare redirect: no body, so nothing is ever rendered for the person.
  res.status(302).set({ Location: target, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).end();
});

router.get("/.well-known/apple-app-site-association", (_req, res) => {
  const body = buildAppleAppSiteAssociation(loadLinkPlatformConfig());
  if (!body) { res.status(404).end(); return; }   // not configured: better no file than a wrong one
  res.set({ "Content-Type": "application/json", "Cache-Control": "public, max-age=300" });
  res.send(JSON.stringify(body));
});

router.get("/.well-known/assetlinks.json", (_req, res) => {
  const body = buildAssetLinks(loadLinkPlatformConfig());
  if (!body) { res.status(404).end(); return; }
  res.set({ "Content-Type": "application/json", "Cache-Control": "public, max-age=300" });
  res.send(JSON.stringify(body));
});

export default router;
