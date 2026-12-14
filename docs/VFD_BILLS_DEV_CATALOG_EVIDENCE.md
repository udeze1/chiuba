# VFD Bills — DEV Catalog Evidence (captured 2026-10-03)

Real, unedited identifiers from VFD DEV (`api-devapps.vfdbank.systems`), via read-only `GET /billerlist` (HTTP 200, status "00", 47 billers) and `GET /billerItems` for each. No payment was made; no token/credential is recorded here. VFD says Biller Items is dynamic and should not be persisted in production code — this file is evidence of the DEV shape only, not a source for hardcoding. DEV lists are limited; PROD will differ.

Pay-call identifiers per `docs/VFD_BILLS_API_REFERENCE.md`: `billerId` = list `id`; `division` = list `division`; `productId` = list `product`; `paymentItem` = item `paymentCode`.

| Category (as returned) | Biller | billerId | division | productId | convenienceFee | Items (paymentCode · amount · fixed · itemFee) |
|---|---|---|---|---|---|---|
| BETTING, LOTTERY AND GAMING | Surebet247 | 1019 | A | 410 |  | **none returned** |
| BETTING, LOTTERY AND GAMING | Superior Bet | 1344 | A | 410 |  | **none returned** |
| BETTING, LOTTERY AND GAMING | Winners Golden Bet | 1449 | A | 410 |  | **none returned** |
| BETTING, LOTTERY AND GAMING | Royalbet | 1986 | A | 410 |  | **none returned** |
| BETTTING, LOTTERY AND GAMING | 1xBet | 1XBET | F | 408 | 30.00 | 848 · 0 · false · 0 |
| BETTING, LOTTERY AND GAMING | Loving Bet | 2129 | A | 410 |  | **none returned** |
| BETTING, LOTTERY AND GAMING | 90mbet.com | 2216 | A | 410 |  | **none returned** |
| Airtime | 9MOBILE | 9mobile | B | 418 |  | **none returned** |
| BETTTING, LOTTERY AND GAMING | Accessbet | ACCESSBET | F | 408 |  | **none returned** |
| Utility | Abuja Electricity | AEDC | F | 408 |  | AEDC_PREPAID · 0 · 0 · 100<br>AEDC_POSTPAID · 0 · 0 · 100 |
| AIRTIME | AIRTEL | AIRTEL_VBANK | G | 424 |  | **none returned** |
| Data | AIRTEL | AIRTEL_VBANK_DATA | G | 426 |  | **none returned** |
| BETTTING, LOTTERY AND GAMING | BangBet | BANGBET | F | 408 |  | **none returned** |
| Utility | Benin Electricity | BEDC | F | 408 |  | BEDC_PREPAID · 0 · 0 · 100<br>BEDC_POSTPAID · 0 · 0 · 100 |
| BETTTING, LOTTERY AND GAMING | Bet9ja | BET9JA | F | 408 | 30.00 | 848 · 0 · false · 0 |
| BETTTING, LOTTERY AND GAMING | BetKing | BETKING | F | 408 | 30.00 | **none returned** |
| BETTTING, LOTTERY AND GAMING | BetLand | BETLAND | F | 408 |  | **none returned** |
| BETTTING, LOTTERY AND GAMING | BetWay | BETWAY | F | 408 | 30.00 | **none returned** |
| BETTTING, LOTTERY AND GAMING | CloudBet | CLOUDBET | F | 408 |  | **none returned** |
| Cable TV | DSTV Subscription | dstv | B | 399 |  | NLTESE36@dstv · 2150 · true · 100<br>NNJ1E36@dstv · 2950 · true · 100<br>NLTESE36_GWALLE36@dstv · 3875 · true · 100<br>NNJ1E36_GWALLE36@dstv · 4675 · true · 100 |
| Cable TV | Showmax | dstvshowmax | B | 407 |  | mobile_only_1@dstvshowmax · 2000.00 · 1 · 0<br>full_1@dstvshowmax · 3500.00 · 1 · 0<br>sports_only_1@dstvshowmax · 3600.00 · 1 · 0<br>mobile_only_3@dstvshowmax · 4000.00 · 1 · 0<br>sports_mobile_only_1@dstvshowmax · 4500.00 · 1 · 0<br>full_sports_mobile_only_1@dstvshowmax · 6500.00 · 1 · 0<br>sports_only_3@dstvshowmax · 7200.00 · 1 · 0<br>mobile_only_6@dstvshowmax · 7800.00 · 1 · 0<br>full_3@dstvshowmax · 9000.00 · 1 · 0<br>sports_mobile_only_3@dstvshowmax · 13500.00 · 1 · 0<br>sports_only_6@dstvshowmax · 14040.00 · 1 · 0<br>full_6@dstvshowmax · 17500.00 · 1 · 0<br>full_sports_mobile_only_3@dstvshowmax · 19500.00 · 1 · 0<br>sports_mobile_only_6@dstvshowmax · 27000.00 · 1 · 0<br>full_sports_mobile_only_6@dstvshowmax · 39000.00 · 1 · 0 |
| Utility | Enugu Disco | EEDC | F | 408 |  | ENUGU_PREPAID · 0 · 0 · 100<br>ENUGU_POSTPAID · 0 · 0 · 100 |
| Utility | Eko Disco | EKEDC | F | 408 |  | EKEDC · 0 · false · 100<br>EKEDC_PREPAID · 0 · 0 · 100<br>EKEDC_POSTPAID · 0 · 0 · 100<br>EKEDC_ORDER_ID · 0 · 0 · 100 |
| AIRTIME | GLO | glong | C | 424 |  | glong · 0 · false · 0 |
| Data | GLO | GLO_VBANK_DATA | G | 426 |  | GLO_VBANK_DATA · 0 · false · 0 |
| BETTTING, LOTTERY AND GAMING | Hallabet | HALLABET | F | 408 |  | **none returned** |
| Utility | Ibadan Electricity | IBEDC | F | 408 |  | IBEDC_PREPAID · 0 · 0 · 100<br>IBEDC_POSTPAID · 0 · 0 · 100 |
| Utility | IKEJA Electricity | IKEDC | F | 408 |  | IKEDC_PREPAID · 0 · 0 · 100<br>IKEDC_POSTPAID · 0 · 0 · 100 |
| (missing) | JAMB | JAMB | B | 399 |  | **none returned** |
| Education | JAMB | JAMB_CORALPAY | F | 408 |  | **none returned** |
| Utility | Jos Electricity | JEDC | F | 408 |  | JEDC_PREPAID · 0 · 0 · 100<br>JEDC_POSTPAID · 0 · 0 · 100 |
| Utility | Kaduna Electricity | KAEDCO | F | 408 |  | KAEDCO_PREPAID · 0 · 0 · 100<br>KAEDCO_POSTPAID · 0 · 0 · 100 |
| Utility | KANO Electricity | KEDCO | F | 408 |  | KEDCO_PREPAID · 0 · 0 · 100<br>KEDCO_POSTPAID · 0 · 0 · 100 |
| BETTTING, LOTTERY AND GAMING | LiveScoreBet | LIVESCOREBET | F | 408 |  | **none returned** |
| BETTTING, LOTTERY AND GAMING | MerryBet | MERRYBET | F | 408 |  | **none returned** |
| Internet Subscription | MTN | mtnng | C | 425 |  | mtnng · 0 · false · 0 |
| AIRTIME | MTN | MTN_NIGERIA | F | 426 |  | **none returned** |
| Data | MTN | MTN_NIGERIA_DATA | F | 426 |  | **none returned** |
| BETTTING, LOTTERY AND GAMING | NaijaBet | NAIJABET | F | 408 |  | **none returned** |
| BETTTING, LOTTERY AND GAMING | NairaBet | NAIRABET | F | 408 |  | **none returned** |
| Utility | Privida Energy | PRIVIDA | F | 408 |  | PRIVIDA · 0 · 0 · 100 |
| BETTTING, LOTTERY AND GAMING | Sportybet | SPORTYBET | F | 408 |  | **none returned** |
| BETTTING, LOTTERY AND GAMING | SupaBet | SUPABET | F | 408 |  | **none returned** |
| BETTTING, LOTTERY AND GAMING | Surebet | SUREBET | F | 408 |  | **none returned** |
| (missing) | WAEC | WAEC | B | 399 |  | **none returned** |
| BETTTING, LOTTERY AND GAMING | Winners Golden Bet | WINNERS_GOLDEN_BET | F | 408 |  | **none returned** |
| Utility | Yobe Electricity | YEDC | F | 408 |  | YEDC_PREPAID · 0 · 0 · 100<br>YEDC_POSTPAID · 0 · 0 · 100 |

## Findings
- **No Water category or biller exists** (0 matches across all 47). Water was removed from CHiUBA (see conversation record).
- Category strings are inconsistent: `Airtime` vs `AIRTIME`, `BETTING…` vs `BETTTING…` (triple T), and JAMB/WAEC have **no category field**. Match on biller `id`, never on category text.
- **29 of 47 billers return zero items**, including MTN/9MOBILE/AIRTEL airtime and MTN/AIRTEL data. Only GLO airtime (`glong`), GLO data and MTN internet (`mtnng`) have items.
- **No data-plan catalog**: the only data item (GLO_VBANK_DATA) is a variable-amount item (amount 0), not a plan list. CHiUBA's plan-code model (`planCode`) has no VFD equivalent shown here.
- Same biller id can appear with different divisions/products (e.g. GLO airtime `glong` C/424 vs `GLO_VBANK`), and EKEDC has an item with productId 412 vs list 408 — pay must use the exact values from the chosen list row/item.
- DISCOs: Enugu (EEDC) exists in DEV with PREPAID/POSTPAID items, itemFee 100. PHED (in CHiUBA UI) and others are not in the DEV list; DEV also has AEDC, BEDC, EKEDC, IBEDC, IKEDC, JEDC, KAEDCO, KEDCO, YEDC, PRIVIDA.
- CHiUBA UI lists GOtv and Startimes; DEV Cable TV has only DSTV and Showmax. Spectranet/Smile (internet) not present; only MTN internet.
- Betting: Bet9ja, 1xBet have an item (paymentCode 848) and convenienceFee 30.00; most other bookmakers return zero items.
- Fees: electricity items carry itemFee 100; some billers carry convenienceFee 30. How these interact with CHiUBA fee engine is undecided.
