'use strict';

// Built-in filter list catalog (UI order = priority order) and bundled seed
// rules so the blocker works out of the box and completely offline.

const BUILTIN_LISTS = [
  {
    id: 'ads',
    name: 'Nova Ads (EasyList)',
    category: 'ads',
    categoryLabel: 'Ads',
    url: 'https://easylist.to/easylist/easylist.txt',
    description: 'General advertising networks and banners',
  },
  {
    id: 'privacy',
    name: 'Nova Privacy (EasyPrivacy)',
    category: 'privacy',
    categoryLabel: 'Privacy / Trackers',
    url: 'https://easylist.to/easylist/easyprivacy.txt',
    description: 'Analytics, telemetry and tracking beacons',
  },
  {
    id: 'annoyances',
    name: 'Nova Annoyances (Fanboy)',
    category: 'annoyances',
    categoryLabel: 'Annoyances / Cookie Notices',
    url: 'https://easylist.to/easylist/fanboy-annoyance.txt',
    description: 'Cookie banners, popups and other page annoyances',
  },
  {
    id: 'ublock',
    name: 'Nova Anti-Adblock (uBlock filters)',
    category: 'anti-adblock',
    categoryLabel: 'Anti-Adblock / uBlock filters',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt',
    description: 'Anti-adblock circumvention and uBlock filter rules',
  },
];

// Host groups used by seed cosmetic rules (the downloaded lists replace these
// with the full upstream rules once fetched).
const YT_HOSTS = 'youtube.com,youtube-nocookie.com';
const GOOGLE_SEARCH_HOSTS = 'google.com,google.co.uk,google.ca,google.com.au,google.de,google.fr,google.es,google.it,google.co.jp,google.co.in,google.com.br,google.com.mx,google.nl,google.se,google.ch,google.at,google.be,google.dk,google.fi,google.no,google.pl,google.ru,google.com.tr,google.co.za,google.ie,google.pt,google.co.nz,google.com.sg,google.com.hk,google.com.tw,google.co.kr,google.com.ar,google.cl,google.com.co,google.com.pe,google.com.ua,google.cz,google.gr,google.hu,google.ro,google.sk,google.bg,google.hr,google.si,google.lt,google.lv,google.ee,google.com.eg,google.com.sa,google.ae,google.co.il,google.co.th,google.com.vn,google.com.ph,google.com.my,google.co.id,google.com.pk,google.com.bd';
const AMAZON_HOSTS = 'amazon.com,amazon.co.uk,amazon.de,amazon.fr,amazon.ca,amazon.co.jp,amazon.it,amazon.es,amazon.com.au,amazon.in,amazon.com.br,amazon.com.mx,amazon.nl,amazon.se,amazon.pl';

// Seed text for each built-in list. Deliberately avoids WHITELIST-protected
// media/auth/CDN network domains (see adblock/whitelist.js); cosmetic rules
// are host-scoped and bundle common ad containers so visual ads are hidden
// even before the full lists finish downloading.
const SEED_RULES = {
  ads: `[Adblock Plus 2.0]
! Nova Ads seed list
||doubleclick.net^
||googlesyndication.com^
||googleadservices.com^
||adservice.google.com^
||criteo.com^
||criteo.net^
||prebid.org^
||adnxs.com^
||adsrvr.org^
||rubiconproject.com^
||pubmatic.com^
||openx.net^
||taboola.com^
||outbrain.com^
||amazon-adsystem.com^
||adform.net^
||moatads.com^
||adsafeprotected.com^
||adroll.com^
||bidswitch.net^
||casalemedia.com^
||smartadserver.com^
||teads.tv^
||3lift.com^
||spotxchange.com^
||yieldmo.com^
||sharethrough.com^
||advertising.com^
||adtechus.com^
||serving-sys.com^
||revcontent.com^
||mgid.com^
||zedo.com^
||tremorhub.com^
||indexww.com^
||sitescout.com^
||districtm.io^
||gumgum.com^
||lijit.com^
||sovrn.com^
||contextweb.com^
||yieldlab.net^
||stickyadstv.com^
||springserve.com^
||innovid.com^
||tremorvideo.com^
||spotx.tv^
||loopme.me^
||fiftyt.com^
! Global safe cosmetic selectors (curated allowlist)
##.adsbox
##.ad-banner
##.ad-placement
##.adsbygoogle
##ins.adsbygoogle
##.advertisement
##.ad-slot
##.ad-container
##.ad-wrapper
##.ad-unit
##.ad-box
##.ad-label
##.ad-overlay
##.sponsored
##.sponsored-ad
##.google-ads
##[id^="google_ads_iframe"]
##iframe[id^="google_ads_iframe"]
##iframe[name^="google_ads_iframe"]
##div[id^="google_ads_iframe"]
##[id^="div-gpt-ad"]
##div[id^="div-gpt-ad"]
##.ad-holder
##.ad-space
##.ad-zone
##.ad-area
##.ad-section
##.ad-inline
##.ad-incontent
##.ad-rectangle
##.ad-leaderboard
##.ad-skyscraper
##.ad-mpu
##.ad-native
##.ad-promo
##.ad-sponsored
##.ad-widget
##.ad-header
##.ad-footer
##.ad-side
##.ad-sidebar
##.ad-left
##.ad-right
##.ad-center
##.ad-banner-wrap
##.adbox
##.advert
##.adverts
##.advert-container
##.advert-wrapper
##.adv-banner
##.adsense
##.ads-banner
##.ads-top
##.ads-bottom
##.ads-sidebar
##.ads-holder
##.ads-space
##.ads-zone
##.ads-section
##.ads-inline
##.adsense-container
##.google-ad
##.google-ads-container
##.google-ad-container
##.google-ad-wrapper
##.sponsored-label
##.sponsored-post
##.sponsored-box
##.sponsored-banner
##.promoted
##.promoted-content
##.promoted-post
##.native-ad
##.native-advertisement
##.banner-ad
##.banner-ads
##.banner-advert
##.banner-advertisement
##.top-ad
##.bottom-ad
##.sidebar-ad
##.incontent-ad
##.inline-ad
##.leaderboard-ad
##.mpu-ad
##.rectangle-ad
##.skyscraper-ad
##.sticky-ad
##.floating-ad
##.overlay-ad
##.text-ad
##.text-ads
##.text-advertisement
##.image-ad
##.video-ad
##.video-ads
##.taboola-container
##.trc_related_container
##.OUTBRAIN
##.outbrain-widget
##.mgid-widget
##.zergnet
##[id^="taboola-"]
##[id^="outbrain_widget"]
##[id^="mgid_"]
##[id^="zergnet-widget"]
##[data-ad]
##[data-google-query-id]
##iframe[src*="doubleclick.net"]
##iframe[src*="googlesyndication.com"]
##iframe[src*="googleadservices.com"]
##iframe[src*="amazon-adsystem.com"]
##iframe[src*="taboola.com"]
##iframe[src*="outbrain.com"]
##iframe[src*="criteo"]
##iframe[src*="adnxs.com"]
##iframe[src*="pubmatic.com"]
##[aria-label="Advertisement"]
! YouTube player ad UI and feed/search/shorts ads
${YT_HOSTS}##.video-ads
${YT_HOSTS}##.ytp-ad-module
${YT_HOSTS}##.ytp-ad-overlay-container
${YT_HOSTS}##.ytp-ad-overlay-slot
${YT_HOSTS}##.ytp-ad-image-overlay
${YT_HOSTS}##.ytp-ad-text-overlay
${YT_HOSTS}##.ytp-ad-player-overlay
${YT_HOSTS}##.ytp-ad-player-overlay-layout
${YT_HOSTS}##.ytp-ad-player-overlay-instream-info
${YT_HOSTS}##.ytp-ad-survey
${YT_HOSTS}##.ytp-ad-message-container
${YT_HOSTS}##.ytp-ad-skip-button-container
${YT_HOSTS}##.ytp-ad-skip-button
${YT_HOSTS}##.ytp-ad-skip-button-modern
${YT_HOSTS}##.ytp-ad-preview-container
${YT_HOSTS}##.ytp-ad-badge
${YT_HOSTS}##.ytp-ad-button
${YT_HOSTS}##.ytp-ad-progress-list
${YT_HOSTS}##.ytp-ad-action-interstitial
${YT_HOSTS}##.ytp-ad-action-interstitial-background-container
${YT_HOSTS}##.ytp-paid-content-overlay
${YT_HOSTS}##.ytp-suggested-action
${YT_HOSTS}##.ytp-featured-product
${YT_HOSTS}##.ytp-cards-teaser
${YT_HOSTS}###player-ads
youtube.com##ytd-ad-slot-renderer
youtube.com##ytd-display-ad-renderer
youtube.com##ytd-in-feed-ad-layout-renderer
youtube.com##ytd-promoted-sparkles-web-renderer
youtube.com##ytd-promoted-video-renderer
youtube.com##ytd-promoted-sparkles-text-search-renderer
youtube.com##ytd-merch-shelf-renderer
youtube.com##ytd-companion-slot-renderer
youtube.com##ytd-action-companion-ad-renderer
youtube.com##ytd-player-legacy-desktop-watch-ads-renderer
youtube.com##ytd-video-masthead-ad-v3-renderer
youtube.com##ytd-video-masthead-ad-advertiser-info-renderer
youtube.com##ytd-banner-promo-renderer
youtube.com##ytd-statement-banner-renderer
youtube.com##ytd-brand-video-shelf-renderer
youtube.com##ytd-brand-video-singleton-renderer
youtube.com##ytd-search-pyv-renderer
youtube.com##ytd-ads-engagement-panel-content-renderer
youtube.com##ytm-ad-slot-renderer
youtube.com##ytm-promoted-video-renderer
youtube.com##ytm-companion-slot
youtube.com##ytm-companion-slot-renderer
youtube.com###masthead-ad
youtube.com###panels-full-bleed-container ytd-ads-engagement-panel-content-renderer
youtube.com###shopping-timely-shelf
youtube.com##ytd-rich-item-renderer:has(ytd-ad-slot-renderer)
youtube.com##ytd-rich-item-renderer:has(ytd-display-ad-renderer)
youtube.com##ytd-rich-item-renderer:has(ytd-in-feed-ad-layout-renderer)
youtube.com##ytd-rich-item-renderer:has(ytd-promoted-sparkles-web-renderer)
youtube.com##ytd-rich-item-renderer:has(ytd-promoted-video-renderer)
youtube.com##ytd-rich-section-renderer:has(ytd-statement-banner-renderer)
youtube.com##ytd-rich-section-renderer:has(ytd-banner-promo-renderer)
youtube.com##ytd-rich-section-renderer:has(ytd-brand-video-shelf-renderer)
youtube.com##ytd-rich-section-renderer:has(ytd-brand-video-singleton-renderer)
youtube.com##ytd-rich-section-renderer:has(ytd-search-pyv-renderer)
youtube.com##ytd-rich-section-renderer:has(ytd-promoted-sparkles-web-renderer)
youtube.com##ytd-watch-next-secondary-results-renderer ytd-ad-slot-renderer
youtube.com##ytd-watch-next-secondary-results-renderer ytd-promoted-sparkles-web-renderer
youtube.com##ytd-watch-next-secondary-results-renderer ytd-promoted-video-renderer
youtube.com##ytd-watch-next-secondary-results-renderer ytd-display-ad-renderer
youtube.com##ytd-reel-video-renderer:has(ytd-ad-slot-renderer)
youtube.com##ytd-shorts ytd-ad-slot-renderer
youtube.com##ytd-search ytd-ad-slot-renderer
youtube.com##ytd-search ytd-promoted-sparkles-web-renderer
youtube.com##ytd-search ytd-promoted-video-renderer
youtube.com##ytd-comments ytd-ad-slot-renderer
youtube.com##ytd-popup-container ytd-ad-slot-renderer
youtube.com###description-inner > ytd-merch-shelf-renderer
youtube.com###contents > ytd-rich-item-renderer:has(> ytd-ad-slot-renderer)
youtube.com###shorts-inner-container .ytd-shorts:has(> .ytd-reel-video-renderer > ytd-ad-slot-renderer)
youtube.com##ytd-watch-flexy > .ytd-watch-next-secondary-results-renderer > ytd-ad-slot-renderer
youtube.com##ytd-two-column-browse-results-renderer > ytd-rich-grid-renderer > #masthead-ad
! Google Search text ads, shopping units and promoted blocks
${GOOGLE_SEARCH_HOSTS}##.uEierd
${GOOGLE_SEARCH_HOSTS}##[data-text-ad]
${GOOGLE_SEARCH_HOSTS}###tads
${GOOGLE_SEARCH_HOSTS}###tadsb
${GOOGLE_SEARCH_HOSTS}###bottomads
${GOOGLE_SEARCH_HOSTS}###tvcap
${GOOGLE_SEARCH_HOSTS}##.ads-ad
${GOOGLE_SEARCH_HOSTS}##.commercial-unit-desktop-top
${GOOGLE_SEARCH_HOSTS}##.commercial-unit-desktop-rhs
${GOOGLE_SEARCH_HOSTS}##.commercial-unit-mobile-top
${GOOGLE_SEARCH_HOSTS}##.commercial-unit-desktop-top .cu-container
${GOOGLE_SEARCH_HOSTS}##.commercial-unit-desktop-rhs .cu-container
${GOOGLE_SEARCH_HOSTS}##.commercial-unit-mobile-top .cu-container
${GOOGLE_SEARCH_HOSTS}##g-section-with-header:has(.uEierd)
! Reddit promoted posts
reddit.com##shreddit-ad-post
reddit.com##shreddit-comments-page-ad
reddit.com##shreddit-progress-bar-ad
reddit.com##[data-testid="ad-post"]
reddit.com##[data-testid="frontpage-ad"]
reddit.com##[data-testid="comments-page-ad"]
reddit.com##.promotedlink
reddit.com###advert-slot
reddit.com##article:has(shreddit-ad-post)
! X / Twitter promoted posts
x.com##[data-testid="placementTracking"]:has([data-testid="adBadge"])
x.com##[data-testid="placementTracking"]:has([aria-label="Promoted"])
x.com##article:has([data-testid="adBadge"])
x.com##div[data-testid="cellInnerDiv"]:has([data-testid="adBadge"])
twitter.com##[data-testid="placementTracking"]:has([data-testid="adBadge"])
twitter.com##[data-testid="placementTracking"]:has([aria-label="Promoted"])
twitter.com##article:has([data-testid="adBadge"])
twitter.com##div[data-testid="cellInnerDiv"]:has([data-testid="adBadge"])
! Facebook, Instagram, LinkedIn
facebook.com##[data-pagelet^="FeedUnit_"]:has([aria-label="Sponsored"])
facebook.com##[data-pagelet^="FeedUnit_"]:has(a[href*="/ads/about"])
facebook.com##div[data-ad-preview="message"]
instagram.com##article:has(a[href*="/ads/about"])
instagram.com##article:has([aria-label="Sponsored"])
linkedin.com##.ad-banner-container
linkedin.com##.feed-shared-update-v2[data-ad]
linkedin.com##[data-id^="urn:li:sponsored"]
! Amazon sponsored product slots
${AMAZON_HOSTS}##[data-component-type="sp-sponsored-result"]
${AMAZON_HOSTS}##[data-cel-widget^="sponsored_"]
${AMAZON_HOSTS}##[data-cel-widget^="adplacements"]
${AMAZON_HOSTS}##.AdHolder
${AMAZON_HOSTS}###sponsored-products-dp_feature_div
${AMAZON_HOSTS}##div[data-component-type="s-search-result"]:has(.s-sponsored-label-text)
! Twitch video/display ads
twitch.tv##.stream-display-ad__container
twitch.tv##.player-ad-overlay
twitch.tv##.video-ad-overlay
twitch.tv##[data-test-selector="ad-banner-default-text"]
`,
  privacy: `[Adblock Plus 2.0]
! Nova Privacy seed list
||google-analytics.com^
||googletagmanager.com^
||googletagservices.com^
||scorecardresearch.com^
||comscore.com^
||quantserve.com^
||hotjar.com^
||mouseflow.com^
||fullstory.com^
||mixpanel.com^
||segment.io^
||amplitude.com^
||connect.facebook.net^
||facebook.net^
||ads.twitter.com^
||analytics.tiktok.com^
||px.ads.linkedin.com^
||statcounter.com^
||clarity.ms^
||mc.yandex.ru^
||branch.io^
||appsflyer.com^
||adjust.com^
||optimizely.com^
||newrelic.com^
||bugsnag.com^
||crazyegg.com^
||luckyorange.com^
||inspectlet.com^
||kissmetrics.com^
||heap.io^
||heapanalytics.com^
||hubspot.com^/analytics
||marketo.net^
||pardot.com^
||omnitagjs.com^
||demdex.net^
||everesttech.net^
||omtrdc.net^
||2o7.net^
||adobedtm.com^/analytics
`,
  annoyances: `[Adblock Plus 2.0]
! Nova Annoyances seed list
##.sponsored-content
##.ad-slot-container
! Host-scoped examples (loaded lists add cookie/consent rules for many sites)
example.com##.cookie-notice
example.com##.cookie-banner
example.org##.newsletter-modal
example.net##.push-notification-prompt
`,
  ublock: `[Adblock Plus 2.0]
! Nova Anti-Adblock / uBlock seed list
||static.ads-twitter.com^
||analytics.twitter.com^
||ads.linkedin.com^
||snap.licdn.com^
||ct.pinterest.com^
||ads.pinterest.com^
||bat.bing.com^
||googleads.g.doubleclick.net^
||pagead2.googlesyndication.com^$script
||adservice.google.com^$script
||fundingchoicesmessages.google.com^
! Extra safe cosmetic selectors
##.ads-container
##.ads-wrapper
##[data-ad-slot]
##[data-ad-client]
`,
};

function seedTextFor(id) {
  return SEED_RULES[id] || '';
}

function builtinById(id) {
  return BUILTIN_LISTS.find(l => l.id === id) || null;
}

function defaultLists() {
  return BUILTIN_LISTS.map(l => ({
    id: l.id, url: l.url, enabled: true, lastUpdated: 0, ruleCount: 0,
  }));
}

module.exports = { BUILTIN_LISTS, SEED_RULES, seedTextFor, builtinById, defaultLists };
