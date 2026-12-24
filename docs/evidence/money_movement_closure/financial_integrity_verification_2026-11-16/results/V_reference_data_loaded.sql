--
-- PostgreSQL database dump
--

\restrict RgfU68XT0T6ZM00bN2hY8Kx2u0qgPFhEMgeXkELMw71nhBJmWSPkccihTXqnN11

-- Dumped from database version 17.6
-- Dumped by pg_dump version 17.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Data for Name: fee_rules; Type: TABLE DATA; Schema: public; Owner: postgres
--

SET SESSION AUTHORIZATION DEFAULT;

ALTER TABLE public.fee_rules DISABLE TRIGGER ALL;

COPY public.fee_rules (id, name, applies_to, fee_type, config, is_active, created_by, created_at, updated_at) FROM stdin;
901ce01f-e095-4fd0-bb5c-75946bcc5a62	Test flat withdrawal fee	external_transfer	flat	{"amount": 50}	f	\N	2026-07-19 15:43:25.758732+01	2026-07-19 15:43:25.758732+01
87ef3fa5-9c3e-4366-9031-d10e4912796f	Group contribution platform fee	contribution	flat	{"amount": 100}	t	\N	2026-08-04 14:18:21.984484+01	2026-08-04 14:18:21.984484+01
9a962d78-4a5f-4160-9fc2-d56491ee417d	ZZ_TEST_OP_VERIFY withdrawal fee	external_transfer	flat	{"amount": 50}	f	\N	2026-08-05 07:46:41.815437+01	2026-08-05 07:46:41.815437+01
c0941e5b-d3b0-4292-a653-a67903530e30	ZZ_TEST_OP_VERIFY withdrawal fee	external_transfer	flat	{"amount": 50}	f	\N	2026-08-05 07:58:35.652718+01	2026-08-05 07:58:35.652718+01
8f4863a9-2be3-413c-8067-ec7ab1f79de8	ZZ_TEST_OP_VERIFY withdrawal fee	external_transfer	flat	{"amount": 50}	f	\N	2026-08-05 08:11:47.050295+01	2026-08-05 08:11:47.050295+01
6945803b-5723-4915-9643-0118c53a03eb	ZZ_TEST_OP_VERIFY withdrawal fee	external_transfer	flat	{"amount": 50}	f	\N	2026-08-05 08:17:17.660207+01	2026-08-05 08:17:17.660207+01
b324859b-24ed-4138-bc0b-937d7811f46f	SANDBOX E2E flat withdrawal fee (disposable db only)	external_transfer	flat	{"amount": 25}	f	\N	2026-11-11 10:48:38.543456+01	2026-11-11 10:48:38.543456+01
9606d36e-fc81-4587-aa92-64d705e3b30b	SANDBOX E2E flat withdrawal fee (disposable db only)	external_transfer	flat	{"amount": 25}	f	\N	2026-11-11 10:51:12.63361+01	2026-11-11 10:51:12.63361+01
c87b473d-a53f-4269-8160-42766042774d	SANDBOX E2E flat withdrawal fee (disposable db only)	external_transfer	flat	{"amount": 25}	f	\N	2026-11-11 10:54:06.168607+01	2026-11-11 10:54:06.168607+01
f713299c-581c-423b-8b74-e7faf1874418	SANDBOX E2E flat withdrawal fee (disposable db only)	external_transfer	flat	{"amount": 25}	f	\N	2026-11-11 10:57:03.593626+01	2026-11-11 10:57:03.593626+01
ae5feaf8-c923-4229-b997-1a641f16f3a5	SANDBOX E2E flat withdrawal fee (disposable db only)	external_transfer	flat	{"amount": 25}	f	\N	2026-11-11 11:04:51.744961+01	2026-11-11 11:04:51.744961+01
1ecab9b0-2ea9-4199-a40f-ef23d6109365	SANDBOX E2E flat withdrawal fee (disposable db only)	external_transfer	flat	{"amount": 25}	f	\N	2026-11-11 11:07:51.302254+01	2026-11-11 11:07:51.302254+01
6efb2a90-5a89-4242-8a43-e41c74f8dad6	SANDBOX E2E flat withdrawal fee (disposable db only)	external_transfer	flat	{"amount": 25}	f	\N	2026-11-11 11:11:41.351661+01	2026-11-11 11:11:41.351661+01
a02be6b5-249c-4fa2-afb0-8afca20e4bb0	SANDBOX E2E flat withdrawal fee (disposable db only)	external_transfer	flat	{"amount": 25}	f	\N	2026-11-11 11:16:18.924343+01	2026-11-11 11:16:18.924343+01
\.


ALTER TABLE public.fee_rules ENABLE TRIGGER ALL;

--
-- Data for Name: referral_reward_policies; Type: TABLE DATA; Schema: public; Owner: postgres
--

ALTER TABLE public.referral_reward_policies DISABLE TRIGGER ALL;

COPY public.referral_reward_policies (id, name, policy_type, config, is_active, created_by, created_at, updated_at) FROM stdin;
618edbba-5f17-463c-ba38-e954595982cc	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	\N	2026-07-30 22:13:28.01929+01	2026-07-30 22:20:56.222+01
7493e287-eb23-44e7-a0ba-a73a6383ae94	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	31887c49-e3c5-4440-8a94-44daa90d2eaa	2026-07-30 22:20:56.629642+01	2026-07-30 22:21:01.722+01
81648e6c-4482-4e78-bc25-303d561602ea	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	a040f716-9b44-45e0-940a-3b2cb3e554ef	2026-07-30 22:21:02.160365+01	2026-07-30 22:24:51.091+01
4733a21e-1dcf-4d33-8f34-0118ed46a924	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	cc270f79-014a-4ac3-84f6-03329a1d90fd	2026-07-30 22:24:51.604357+01	2026-07-30 22:24:57.301+01
05cdc03d-8de9-4347-98bd-3c99df566e4f	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	b90e27f7-acda-4c8f-8ed3-2f78bf1f34f0	2026-07-30 22:24:57.728176+01	2026-07-30 22:54:25.892+01
9b203fbd-657a-4539-832e-03269a77e3a7	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	39708c6e-3ea5-4ef9-8256-347c86cb39d2	2026-07-30 22:54:26.482615+01	2026-07-30 22:54:32.336+01
180a06b3-8b96-44d1-843c-2850e198e442	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	0275704e-3bc5-46a5-898c-9ab1633039ab	2026-07-30 22:54:32.764217+01	2026-07-30 23:50:52.679+01
ae267aeb-b549-456e-a623-d4f4f03e97e3	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	d3613baa-4176-43c0-aefb-38a0fc121d4c	2026-07-30 23:50:53.155443+01	2026-07-30 23:50:58.909+01
2b979971-240d-41c6-afc7-9418f7b4e987	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	7084ca44-d1ac-4fb7-86f3-818541da9e61	2026-07-30 23:50:59.371243+01	2026-07-31 09:36:08.724+01
60648c9c-8b11-4de2-a6cf-092df50bd558	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	24bd868c-c5e7-42c9-81b0-f9268a53dd7f	2026-07-31 09:36:08.929862+01	2026-07-31 09:36:14.766+01
5b752b14-e983-49d7-9054-34762e16728d	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	29f7b123-eb5c-4c8d-b060-480424c1f1e7	2026-07-31 09:36:14.956832+01	2026-07-31 16:33:33.737+01
cc179ce9-a781-4959-ac17-3780fb89a501	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	70a170f5-d0da-4a44-8dc1-97edf3282c29	2026-07-31 16:33:34.165997+01	2026-07-31 16:33:39.581+01
59c6d5b7-d495-4bb7-b2a1-877a522c263c	ZZ_TEST_IDEM_VERIFY_POLICY_1785850619226	referral_reward	{"rewardType": "fixed", "rewardValue": 777, "triggerType": "first_contribution"}	f	863bbcc8-aeb0-4423-8f06-ae474f9f9220	2026-08-04 14:36:58.761639+01	2026-08-04 14:37:05.471+01
f3d15edc-354e-4e7f-8524-6ef5d90a3ce6	ZZ_TEST_OP_VERIFY_POLICY_1785913152384	referral_reward	{"rewardType": "fixed", "rewardValue": 555, "triggerType": "first_contribution"}	f	df992416-285f-4244-9d79-0a561551b08f	2026-08-05 07:59:11.069625+01	2026-08-05 07:59:18.944+01
a0191ec2-1f62-4761-b30d-758bfa8f3999	ZZ_TEST_OP_VERIFY_POLICY_1785913940598	referral_reward	{"rewardType": "fixed", "rewardValue": 555, "triggerType": "first_contribution"}	f	45afcc7b-8a3f-4210-8144-743896608894	2026-08-05 08:12:19.25325+01	2026-08-05 08:12:34.488+01
6e759245-4f59-4a15-877a-14f867acc1cc	ZZ_TEST_OP_VERIFY_POLICY_1785914267715	referral_reward	{"rewardType": "fixed", "rewardValue": 555, "triggerType": "first_contribution"}	f	deaa9181-fdb1-4d16-b6a7-012407a19c5b	2026-08-05 08:17:47.029315+01	2026-08-05 08:17:57.098+01
9ce3b410-39b6-4b7e-8f5d-c4ca6b6cbc49	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	3cbae848-f0d6-4567-be8b-e16fd710a540	2026-07-31 16:33:40.00323+01	2026-08-05 20:53:51.003+01
13879de5-db1d-4111-ae84-f40b700a92b6	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	99f31a53-ebfd-4b04-8033-dc4c80f05647	2026-08-05 20:53:49.363386+01	2026-08-05 20:53:59.288+01
787c09f0-a961-4e8e-981a-49084961d8b9	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	47e43274-dcb7-4e2d-890e-85e49b7bb9eb	2026-08-05 20:53:58.025218+01	2026-08-05 21:25:28.081+01
44844512-fe23-43b8-a516-3c3800047d0a	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	3f9b0173-85bc-498b-8a47-26a251c4c5b9	2026-08-05 21:25:26.428834+01	2026-08-05 21:25:36.415+01
c5b40c2b-cf1c-4835-b5d7-c755131c774a	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	914d715c-393b-4449-9ab1-a76693a92912	2026-08-05 21:25:34.723361+01	2026-08-05 22:31:37.967+01
07fbe0e7-b1fb-4320-8ec9-0639a077581f	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	0dc4000c-a45c-41b5-af38-428a0bd52032	2026-08-05 22:31:36.726219+01	2026-08-05 22:31:47.757+01
7801c980-0e85-4417-a12e-7edb6201241b	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	b363efca-bda2-42b5-a490-d596ebc0c89c	2026-08-05 22:31:46.158003+01	2026-08-09 08:40:16.922+01
a6f74ed9-966a-4b9f-b8c7-624633ff8654	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	1a1a140e-917d-4ba3-a9bf-1f72ee02f9a6	2026-08-09 08:40:15.293926+01	2026-08-09 08:40:22.398+01
919f3c3e-dbfb-4fc3-b1ed-3c552a9fb915	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	225432b7-5fc0-4ad0-afe6-68db13cacec2	2026-08-09 08:40:20.690936+01	2026-08-09 09:10:01.205+01
caf792e7-1f94-4eb7-a718-59234cc8ed4d	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	51ef83e9-4fb3-471f-9514-56006805d89e	2026-08-09 09:09:59.584065+01	2026-08-09 09:10:07.248+01
01ca8f52-a4f5-447e-9f6e-c6a65c164083	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	e4df0656-29d4-4270-b680-8a7c5865e1a2	2026-08-09 09:10:05.596607+01	2026-08-12 20:07:57.929+01
6275c5b9-0140-4e54-af43-5aff96d76e51	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	4c9b9fcd-dc42-4e76-a4ae-c895d66e0d9b	2026-08-12 20:07:55.17622+01	2026-08-12 20:08:03.831+01
0b3e38ee-1d09-4505-8109-758c6099765d	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	eaaeb651-6754-4596-9e6f-6e8fcfc960b6	2026-08-12 20:08:00.935785+01	2026-08-12 20:20:37.297+01
03849663-2b7c-42ed-91df-01634609940d	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	f516e9e5-f31a-4419-bd81-0523ad7d44d4	2026-08-12 20:20:34.412354+01	2026-08-12 20:20:41.607+01
65bb3064-ecaa-42b5-ba0f-6736b70d05c7	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	fdd38037-e180-4bc4-8ebd-1cabf678ae57	2026-08-12 20:20:38.702344+01	2026-08-13 21:44:42.912+01
a3b792d4-211f-4e27-b8f6-1aa93e7b4826	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	a98fd4a3-8723-48b4-b62b-cd34ccb01755	2026-08-13 21:44:39.847345+01	2026-08-13 21:44:47.664+01
1fc9844d-f558-4e3c-8c99-19326291bf69	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	2ac3b0a8-8d04-47d6-848c-ba43423e6a2a	2026-08-13 21:44:44.534943+01	2026-08-20 11:54:06.269+01
0d02f9ed-fabc-4dbb-aa83-fb30ae44c58f	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	e3693760-9bfc-499a-baff-4a4833883387	2026-08-20 11:54:04.881559+01	2026-08-20 11:54:10.821+01
86ca9e14-f5a6-43cb-8962-6b4a6e713c54	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	a42925d7-1582-41cd-93e2-0ba5152f2e97	2026-08-20 11:54:09.459625+01	2026-08-20 12:24:25.655+01
f6e54c76-7c17-4d6b-b843-1053839721fb	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	25718032-17ce-4ea9-9158-50fb449a0c25	2026-08-20 12:24:24.542942+01	2026-08-20 12:24:31.694+01
d9c1d578-1989-4680-a374-ef53d11d1227	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	c29cd99f-0eb2-4c01-a335-bf70fe5c0732	2026-08-20 12:24:30.595825+01	2026-09-21 14:33:08.366+01
f338537d-9f31-49f4-8d64-78b643070247	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	e2b75222-485a-47ef-a739-d823e149b00c	2026-09-21 14:33:08.942438+01	2026-09-21 14:33:13.515+01
9fd0dcd5-a598-4047-bf81-1930f31e7035	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	dc0e0538-facf-45c1-9afb-da9d2c14e998	2026-09-21 14:33:14.010309+01	2026-09-26 01:46:11.087+01
f7d5d4e2-3192-48f8-a7b1-c616349151cf	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	e0ddbdbe-d281-49ef-a781-d6cad564ca00	2026-09-26 01:46:11.790408+01	2026-09-26 01:46:16.08+01
dca05f28-5713-4e65-a5d7-129989cc8f5c	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	b532d192-bb03-4505-91b8-dcf1af4a456b	2026-09-26 01:46:16.714252+01	2026-10-04 14:26:16.368+01
4371ded8-9f0b-43dd-9874-8fffa4f2aa25	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	25bd586d-038b-40fe-91d2-07a2274472e9	2026-10-04 14:26:15.110523+01	2026-10-04 14:26:21.048+01
ef940c46-4b74-42d1-834c-e35c08dc5baa	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	7f65fd2c-ff06-41a4-bf81-a9cb6da76aba	2026-10-04 14:26:19.761415+01	2026-10-04 17:24:32.571+01
f1d68d96-35f7-407f-bf40-26188537541c	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	2d9b218a-e99b-4538-b261-18a3c50444d2	2026-10-04 17:24:31.354735+01	2026-10-04 17:24:41.512+01
9207af5f-ba31-435e-8553-b8b255e529b5	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	a1adb0c6-3ed0-45cf-83f5-7b1c7d1b3998	2026-10-04 17:24:40.291114+01	2026-10-04 18:51:47.321+01
1df4e3da-6da6-4f23-b8dc-c5e10db920b3	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	4dfe23f0-6b52-4fcd-acbe-ef43523253d5	2026-10-04 18:51:46.109811+01	2026-10-04 18:51:51.764+01
5fce5dc4-d576-433c-85bc-7aa6f0647ca5	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	a7886136-c092-4f6d-85f6-1de5d7612e4b	2026-10-04 18:51:50.583144+01	2026-10-04 19:30:23.933+01
a71a9606-7a0f-47a1-b914-e3ecac9f2d65	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	020330b8-3aaa-4c73-92c3-4434d802b109	2026-10-04 19:30:22.738436+01	2026-10-04 19:30:28.241+01
74f23550-8c37-4e1e-abdc-2374db25989e	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	df9e17de-5327-4cab-94f2-345145ab9884	2026-10-04 19:30:27.057259+01	2026-10-05 01:43:07.223+01
8cc50266-4a56-4572-b50e-38b985ef5d08	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	309660dd-5e57-48bb-b5f0-c46b61c9acbc	2026-10-05 01:43:05.844377+01	2026-10-05 01:43:11.77+01
63cb06ad-6278-4df9-819d-3785cdc03430	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	19727841-33c6-41ad-8c94-67b8009f0007	2026-10-05 01:43:10.538762+01	2026-10-09 00:47:24.691+01
78ed4a15-9915-4093-b577-3a8205f3b752	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	f4b91630-8069-4d35-a2cb-49e40ce9546b	2026-10-09 00:47:25.05065+01	2026-10-09 00:47:30.488+01
20795358-1aec-40a7-ac97-fd11441947a2	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	48df0962-8919-42f1-9fb1-51872a0a4d97	2026-10-09 00:47:30.715806+01	2026-10-09 12:05:39.294+01
e7249153-3fc0-4010-84d8-85e486673f15	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	71885ff5-4b62-40e0-8a4b-f39a070a1b84	2026-10-09 12:05:41.465692+01	2026-10-09 12:10:29.102+01
64f65cfd-e9b0-4861-8287-16390ed02605	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	8242720a-1d26-4c83-a59e-1953d08c7291	2026-10-09 12:10:30.437613+01	2026-10-09 12:10:37.702+01
d52bea69-bbed-407a-bd94-2476476ab6f4	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	74adc6d6-c4c0-4a5e-8d5e-7721f8d33a03	2026-10-09 12:10:38.997777+01	2026-10-09 12:13:57.952+01
f3056512-93d6-45cf-9bdc-ea1d91fbbbb0	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	69ebb3e1-b647-4f29-ba4d-4a46998ee181	2026-10-09 12:13:59.586503+01	2026-10-09 12:14:04.81+01
52360eb9-ecfe-4275-9930-3243cb77fac7	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	5854aa75-29cc-421f-9506-0757622e3edc	2026-10-09 12:14:06.432046+01	2026-10-09 13:16:29.661+01
9875b1cd-53e7-4dcd-ac28-a2dced46e21c	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	48df0962-8919-42f1-9fb1-51872a0a4d97	2026-10-09 13:16:31.403252+01	2026-10-09 13:19:10.966+01
4c2706bc-4637-42d2-a881-0499ff8eedbb	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	34c1905a-d545-49cd-b2c3-209ed088f9a0	2026-10-09 13:19:12.251326+01	2026-10-09 13:19:15.53+01
6f34e45c-c752-4ae6-8f48-28ac937a7376	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	84b43565-2acb-4c1f-bac1-94c373abe3ac	2026-10-09 13:19:16.833093+01	2026-10-09 14:19:02.674+01
455eee33-4440-405f-986b-cb8601b7084c	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	d7e15bad-7893-42e4-9a2e-7c2b13452899	2026-10-09 14:19:04.290563+01	2026-10-09 14:19:07.644+01
44653cd0-058c-48d9-8b03-902d07831108	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	9dfca5ab-ba36-4e32-9d45-b00aa685fadf	2026-10-09 14:19:09.220306+01	2026-11-09 18:26:23.403+01
4ec32ee7-9fea-4b3b-9c02-4dc74f65129e	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	476a12fe-6233-4197-bdbb-4a78f3bd3f94	2026-11-09 18:26:23.45075+01	2026-11-09 18:26:23.759+01
e7459ea7-3fb9-4da2-9d0f-5249e0f2be2d	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	99544467-c397-4dcc-894d-5e649e5bc26b	2026-11-09 18:26:23.843474+01	2026-11-09 18:50:43.949+01
c0770ec7-caef-45b3-ab3f-8f0642452c59	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	01569f82-17ea-44f3-9348-ad1c725ec7da	2026-11-09 18:50:43.985703+01	2026-11-09 18:50:44.136+01
d1ae9fe5-353c-4dbd-a405-9a1989d8a76a	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	2af2bcbb-64c0-433f-b0fd-a93485fbce20	2026-11-09 18:50:44.17519+01	2026-11-09 19:00:50.137+01
9aa27903-49f6-417d-bf94-53a1d1ff4e33	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	ef69a575-45e1-4a17-a6b3-480866964a45	2026-11-09 19:00:50.167459+01	2026-11-09 19:00:50.358+01
571d153d-60bf-41a8-be09-7c7d1aae2918	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	88c82fa6-a514-41c9-a1f8-a03d0730f7ea	2026-11-09 19:00:50.390721+01	2026-11-10 00:37:23.571+01
fccac09f-3265-4665-b64d-10a43b3140c8	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	b8f1a713-a57c-4782-bd52-1454b7aaf3c6	2026-11-10 00:37:23.605042+01	2026-11-10 00:37:23.824+01
dc34547b-d84a-4d1b-9c9d-8a84ea14357d	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	ecfb5158-ed47-48e9-b884-f062d0b4c36a	2026-11-10 00:37:23.855837+01	2026-11-10 13:33:35.101+01
bef3bda2-fdcd-46ee-9db9-9b7d9e67b597	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	9dd18385-f5dd-4dee-b2eb-5cfaeb8b7ace	2026-11-10 13:33:35.116917+01	2026-11-10 13:33:35.296+01
68176d44-4c04-42e6-8f0c-3d816667bde0	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	0bb6c009-76e8-4f9d-bc20-bd8de2d4bb91	2026-11-10 13:33:35.321421+01	2026-11-10 14:49:21.326+01
810a4f96-32ca-461f-968b-a99fb3846069	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	28d622c2-d3c8-43d6-9a59-e18b12556d04	2026-11-10 14:49:21.363438+01	2026-11-10 14:49:21.547+01
cfbb9828-3a07-4a0c-b716-6acfac2f1c57	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	12b2de0a-4569-4ba2-a0fc-87726334a2f2	2026-11-10 14:49:21.583407+01	2026-11-10 17:42:12.381+01
549486ef-dd00-42a8-ac6e-f67d191cffe7	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	d3bb8de5-9406-4f34-8143-62bb25f6ea30	2026-11-10 17:42:12.422306+01	2026-11-10 17:42:12.572+01
1e5c0de9-7901-4e9f-961e-74dfba289a1f	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	4a460310-64e4-42e3-8247-92083ff6da24	2026-11-10 17:42:12.610705+01	2026-11-10 20:21:51.136+01
9c3502b8-1b35-44dd-89f1-f8b50daac560	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	362ca7f4-b144-4b7b-a186-0a80506d0481	2026-11-10 20:21:51.164751+01	2026-11-10 20:21:51.366+01
3fe038ac-8548-49fc-be20-a3993ff0d22b	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	4fe015a0-cccc-40b6-b096-18bfd157ba18	2026-11-10 20:21:51.388189+01	2026-11-10 21:52:06.514+01
731c44ef-343f-4c31-ba60-acf57c6f32f2	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	e195a6cf-908d-4391-bab3-f6966578d4f3	2026-11-10 21:52:06.537704+01	2026-11-10 21:52:06.763+01
d923c295-7fdf-4ad9-8414-323cc91d5cfc	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	01b4b1b2-9f75-4108-a3c2-b0bc43896ebb	2026-11-10 21:52:06.84017+01	2026-11-10 21:55:07.995+01
311e0f46-0f9a-49fd-b580-337841e22e9a	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	f4319eec-45a2-4015-94e2-8fd4cd0e79b6	2026-11-10 21:55:08.025783+01	2026-11-10 21:55:08.269+01
cb69bc44-e1c5-4255-9715-6c0dd5df4a21	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	7fdb91cd-c591-4d7c-84ea-ecbb53a58375	2026-11-10 21:55:08.299458+01	2026-11-10 21:58:33.496+01
f9cd60ae-cc1c-4e0d-8591-fb6cd4f266cb	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	351a4023-872a-4585-b84a-407e91a71c15	2026-11-10 21:58:33.52819+01	2026-11-10 21:58:33.735+01
83b79928-bbae-46e7-9557-df763cffaf57	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	e2a4ad3f-6e82-4fe4-ae0c-17547d0cf577	2026-11-10 21:58:33.766914+01	2026-11-10 22:00:01.624+01
392824cf-bcf3-4cec-b47f-eeef46b9e487	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	e81d3fff-3ab3-40ae-b8a0-742cef557db8	2026-11-10 22:00:01.657754+01	2026-11-10 22:00:01.897+01
c54e3088-56bf-4416-9e8a-4f84ff22b1f0	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	734fe86b-6e3d-478e-bdd8-7484ade6956d	2026-11-10 22:00:01.925893+01	2026-11-10 22:01:32.26+01
39fbeca9-b6c3-4a9e-9435-7040eb74aca5	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	643b0e3e-432b-466e-935f-abd89ea5b16f	2026-11-10 22:01:32.289288+01	2026-11-10 22:01:32.547+01
fa75a591-444f-4969-b5b7-2a4590cd88e0	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	2b07f61c-2192-44b8-966f-9aa5b9da5da8	2026-11-10 22:01:32.576128+01	2026-11-11 00:20:04.102+01
9a8ddfe4-be1e-44ce-aa14-aa13b2ea1a0f	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	5c24ce09-1ad7-4d99-82bc-6ed85ba8b66f	2026-11-11 00:20:04.118041+01	2026-11-11 00:20:04.348+01
b7b65ba5-6234-418f-9ad0-f5f7583758b2	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	e0c3c6c4-c5d4-495a-83ae-205263ffeca0	2026-11-11 00:20:04.36144+01	2026-11-11 18:32:26.109+01
6cbe48cf-605f-4367-964e-5b8ca94f5194	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	aa8118df-2eba-4d54-aabe-af5755095791	2026-11-11 18:32:26.139356+01	2026-11-11 18:32:26.372+01
3e489177-9983-4690-97e0-6e2d526ab826	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	8e83ce39-7e8a-488d-9162-10c717da51ef	2026-11-11 18:32:26.393354+01	2026-11-11 22:50:20.096+01
1735cb76-11a1-4055-a29d-d9509479cd8f	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	c6850c7a-1a41-4fcf-bbce-50cf87298157	2026-11-11 22:50:20.110509+01	2026-11-11 22:50:20.511+01
9cfb19e6-dab2-45b2-bc5d-aa1492fc2c6a	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	1c18dcde-293f-4f7a-934e-4e9ed5c4bf9c	2026-11-11 22:50:20.535066+01	2026-11-11 22:51:30.224+01
4caeee3e-c011-45ce-bb83-7302fd25d626	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	3da9cddf-ad6b-4ea1-8282-700ce90ccc3a	2026-11-11 22:51:30.254962+01	2026-11-11 22:51:30.464+01
0f19e998-8871-4b0b-9f67-ec75ce57373e	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	f3eeac5e-26f9-417a-80b7-b070115c1b2b	2026-11-11 22:51:30.488991+01	2026-11-11 22:52:22.32+01
0ae9af0c-a497-482b-919e-9e249fe13417	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	9cea22ac-0a5c-4168-a19d-6fc5effefc4c	2026-11-11 22:52:22.354353+01	2026-11-11 22:52:22.599+01
413dd1aa-48d2-406f-ab43-96aeb6845a6d	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	7faa415e-d94e-47fc-84cb-b1d1c61213b8	2026-11-11 22:52:22.638242+01	2026-11-11 23:40:53.596+01
b8515480-a897-4e53-aea8-9b6967f8e1c3	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	9307b6af-1b5d-4eda-80ba-ac1faf78ec88	2026-11-11 23:40:53.630344+01	2026-11-11 23:40:53.914+01
60149f13-a9b6-467d-89bd-895445740538	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	1de88628-07e0-4c1f-bd96-0d461a3bebef	2026-11-11 23:40:53.945403+01	2026-11-12 03:55:48.615+01
61caa047-1563-4053-a837-9c2bc48cd760	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	98196e38-ef91-452e-b7b1-cb5917c8b88b	2026-11-12 03:55:48.65662+01	2026-11-12 03:55:48.978+01
4124d79a-ae06-493f-bc0b-eacafbe3f2ff	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	e07d8190-f629-462c-adb2-a5c910df09e1	2026-11-12 03:55:49.017259+01	2026-11-12 19:44:05.637+01
4d237564-19ca-4441-bbc2-1c9ec579c02a	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	8f575000-5e16-4d67-be76-4ef67f1418a4	2026-11-12 19:44:05.671182+01	2026-11-12 19:44:05.883+01
655fbeaa-82af-431e-aa11-cc8cd5eff038	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	9a12a3ae-bc0a-47fe-b01a-856aba6eae4e	2026-11-12 19:44:05.922068+01	2026-11-13 00:50:24.412+01
5e71bc11-c846-4648-a0f9-bc40c242cda0	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	5ce1ff60-b6c3-4aa1-b0ad-0e39d80a24fc	2026-11-13 00:50:24.443382+01	2026-11-13 00:50:24.716+01
36da7d7c-e4cf-4a59-9168-18caac4e62d1	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	f	61eafbf3-39f9-42ca-a438-2d11a18891ff	2026-11-13 00:50:24.736478+01	2026-11-13 00:53:42.833+01
a66ce76b-6b7d-43e6-ad23-4627c43c3c7f	ZZ_TEST policy switch	referral_reward	{"rewardType": "percentage", "rewardValue": 10, "triggerType": "first_payout"}	f	f04a514f-138a-40f0-a5a2-cef26a5b59a1	2026-11-13 00:53:42.851247+01	2026-11-13 00:53:43.438+01
9c75bd40-bcf3-4a21-af07-7ccda9da4711	Referral reward — placeholder default (pending VFD commercial terms)	referral_reward	{"rewardType": "fixed", "rewardValue": 500, "triggerType": "first_contribution"}	t	0109500c-a79e-4071-a7ba-dee98d4034bc	2026-11-13 00:53:43.472292+01	2026-11-13 00:53:43.472292+01
\.


ALTER TABLE public.referral_reward_policies ENABLE TRIGGER ALL;

--
-- Data for Name: risk_policies; Type: TABLE DATA; Schema: public; Owner: postgres
--

ALTER TABLE public.risk_policies DISABLE TRIGGER ALL;

COPY public.risk_policies (id, name, policy_type, config, is_active, created_by, created_at, updated_at) FROM stdin;
d98097cd-b820-4354-8a76-00d37868ffc1	Withdrawal manual review — default	withdrawal_manual_review	{"amountThreshold": 1000000, "requireOnRiskStates": ["watch", "review"]}	t	\N	2026-07-19 14:59:32.504267+01	2026-07-19 14:59:32.504267+01
a8f58954-ef9c-4736-8402-4d66d9961091	Utility manual review — default	utility_manual_review	{"amountThreshold": 100000, "requireOnRiskStates": ["watch", "review"]}	t	\N	2026-07-30 07:53:30.261075+01	2026-07-30 07:53:30.261075+01
\.


ALTER TABLE public.risk_policies ENABLE TRIGGER ALL;

--
-- Data for Name: rule_definitions; Type: TABLE DATA; Schema: public; Owner: postgres
--

ALTER TABLE public.rule_definitions DISABLE TRIGGER ALL;

COPY public.rule_definitions (id, event_type, outcome_status, intent_class, scope, priority, risk_severity, effective_from, effective_until, min_kyc_tier, max_transaction_limit, free_rider_threshold, contribution_lookback_days, min_contribution_rate, signal_core, signal_value, apply_context, saturation_group, description, is_active, version, created_at, updated_at) FROM stdin;
a1b2c3d4-0002-0000-0000-000000000002	payout_completed	success	\N	group_savings	5	low	2026-07-01 14:09:37.454184+01	\N	\N	\N	2	90	0.6	consistency	0.5	t	\N	Payout distributed — group cycle consistency	t	1	2026-07-01 14:09:37.454184+01	2026-07-01 14:09:37.454184+01
a1b2c3d4-0003-0000-0000-000000000003	transfer_completed	success	\N	all	5	low	2026-07-01 14:09:37.454184+01	\N	\N	\N	2	90	0.6	engagement	0.3	t	\N	Transfer sent — active platform engagement	t	1	2026-07-01 14:09:37.454184+01	2026-07-01 14:09:37.454184+01
a1b2c3d4-0004-0000-0000-000000000004	transfer_completed	success	\N	all	5	low	2026-07-01 14:09:37.454184+01	\N	\N	\N	2	90	0.6	stability	0.3	t	\N	Deposit received — financial stability signal	t	1	2026-07-01 14:09:37.454184+01	2026-07-01 14:09:37.454184+01
a1b2c3d4-0005-0000-0000-000000000005	withdrawal_completed	success	\N	all	3	low	2026-07-01 14:09:37.454184+01	\N	\N	\N	2	90	0.6	engagement	0.2	t	\N	Withdrawal executed — financial activity signal	t	1	2026-07-01 14:09:37.454184+01	2026-07-01 14:09:37.454184+01
a1b2c3d4-0006-0000-0000-000000000006	airtime_purchase	success	\N	daily_utilities	3	low	2026-07-01 14:09:37.454184+01	\N	\N	\N	2	90	0.6	engagement	0.2	t	\N	Airtime or data bought — utility engagement	t	1	2026-07-01 14:09:37.454184+01	2026-07-01 14:09:37.454184+01
a1b2c3d4-0007-0000-0000-000000000007	bill_payment	success	\N	daily_utilities	5	low	2026-07-01 14:09:37.454184+01	\N	\N	\N	2	90	0.6	stability	0.4	t	\N	Bill paid — financial discipline and stability	t	1	2026-07-01 14:09:37.454184+01	2026-07-01 14:09:37.454184+01
a1b2c3d4-0008-0000-0000-000000000008	withdrawal_reversed	reversed	\N	all	8	low	2026-07-01 14:09:37.454184+01	\N	\N	\N	2	90	0.6	stability	-0.3	t	\N	Withdrawal reversed — provider issue stability dip	t	1	2026-07-01 14:09:37.454184+01	2026-07-01 14:09:37.454184+01
a1b2c3d4-0009-0000-0000-000000000009	utility_confirmed	success	genuine_attempt	daily_utilities	100	low	2026-07-04 08:03:29.792163+01	\N	\N	\N	2	90	0.6	engagement	0.2	t	\N	User purchased mobile data — regular utility engagement signal	t	1	2026-07-04 08:03:29.792163+01	2026-07-04 08:03:29.792163+01
b1c2d3e4-0001-0000-0000-000000000001	transfer_completed	failed	\N	all	1	high	2026-07-17 20:11:14.193188+01	\N	1	50000	2	90	0.6	compliance_gate	0	t	\N	CBN Tier 1 daily outflow limit (₦50,000) — pre-flight gate, not a post-event rule	t	1	2026-07-17 20:11:14.193188+01	2026-07-17 20:11:14.193188+01
b1c2d3e4-0002-0000-0000-000000000002	transfer_completed	failed	\N	all	1	high	2026-07-17 20:11:14.193188+01	\N	2	200000	2	90	0.6	compliance_gate	0	t	\N	CBN Tier 2 daily outflow limit (₦200,000) — pre-flight gate, not a post-event rule	t	1	2026-07-17 20:11:14.193188+01	2026-07-17 20:11:14.193188+01
b1c2d3e4-0003-0000-0000-000000000003	transfer_completed	failed	\N	all	1	high	2026-07-17 20:11:14.193188+01	\N	3	5000000	2	90	0.6	compliance_gate	0	t	\N	CBN Tier 3 daily outflow limit (₦5,000,000) — pre-flight gate, not a post-event rule	t	1	2026-07-17 20:11:14.193188+01	2026-07-17 20:11:14.193188+01
b1c2d3e4-0004-0000-0000-000000000004	transfer_completed	failed	\N	all	1	high	2026-07-17 20:11:14.193188+01	\N	1	300000	2	90	0.6	compliance_gate	0	t	\N	CBN Tier 1 maximum wallet balance (₦300,000) — pre-flight gate on deposits	t	1	2026-07-17 20:11:14.193188+01	2026-07-17 20:11:14.193188+01
b1c2d3e4-0005-0000-0000-000000000005	transfer_completed	failed	\N	all	1	high	2026-07-17 20:11:14.193188+01	\N	2	500000	2	90	0.6	compliance_gate	0	t	\N	CBN Tier 2 maximum wallet balance (₦500,000) — pre-flight gate on deposits	t	1	2026-07-17 20:11:14.193188+01	2026-07-17 20:11:14.193188+01
b1c2d3e4-0006-0000-0000-000000000006	group_created	failed	\N	group_savings	5	medium	2026-07-17 20:11:14.193188+01	\N	\N	\N	2	90	0.6	compliance_gate	0	t	\N	Trust score below 0.4 (Known band) — blocks group creation	t	1	2026-07-17 20:11:14.193188+01	2026-07-17 20:11:14.193188+01
b1c2d3e4-0007-0000-0000-000000000007	group_activated	failed	\N	group_savings	5	high	2026-07-17 20:11:14.193188+01	\N	\N	\N	2	90	0.6	compliance_gate	0	t	\N	Group composition/health check failed — blocks activation	t	1	2026-07-17 20:11:14.193188+01	2026-07-17 20:11:14.193188+01
b1c2d3e4-0008-0000-0000-000000000008	payout_completed	failed	\N	group_savings	5	medium	2026-07-17 20:11:14.193188+01	\N	\N	\N	2	90	0.6	compliance_gate	0	t	\N	Trust score below 0.4 (Trusted band) — blocks early payout	t	1	2026-07-17 20:11:14.193188+01	2026-07-17 20:11:14.193188+01
b1c2d3e4-0009-0000-0000-000000000009	group_activated	failed	\N	group_savings	5	high	2026-07-17 20:11:14.193188+01	\N	\N	\N	2	90	0.6	compliance_gate	0	t	\N	Group composition thresholds not met — blocks activation	t	1	2026-07-17 20:11:14.193188+01	2026-07-17 20:11:14.193188+01
b1c2d3e4-0010-0000-0000-000000000010	group_joined	failed	\N	group_savings	5	high	2026-07-17 20:11:14.193188+01	\N	\N	\N	2	90	0.6	compliance_gate	0	t	\N	KYC tier daily limit does not support this group's contribution amount — blocks join	t	1	2026-07-17 20:11:14.193188+01	2026-07-17 20:11:14.193188+01
b1c2d3e4-0011-0000-0000-000000000011	transfer_completed	failed	\N	all	1	critical	2026-07-17 20:11:14.193188+01	\N	\N	\N	2	90	0.6	compliance_gate	0	t	\N	AML risk_state=restricted — blocks every restricted action platform-wide	t	1	2026-07-17 20:11:14.193188+01	2026-07-17 20:11:14.193188+01
b1c2d3e4-0012-0000-0000-000000000012	group_health_degraded	failed	\N	group_savings	5	medium	2026-07-18 10:32:25.575221+01	\N	\N	\N	2	90	0.6	compliance_gate	0	t	\N	Free-rider score above threshold — flags member and notifies group leader, never auto-blocks a payout	t	1	2026-07-18 10:32:25.575221+01	2026-07-18 10:32:25.575221+01
a1b2c3d4-0012-0000-0000-000000000012	account_frozen	success	\N	all	8	medium	2026-07-20 16:21:43.758899+01	\N	\N	\N	2	90	0.6	stability	-0.3	t	\N	Account frozen by admin	t	1	2026-07-20 16:21:43.758899+01	2026-07-20 16:21:43.758899+01
a1b2c3d4-0013-0000-0000-000000000013	account_unfrozen	success	\N	all	8	low	2026-07-20 16:21:43.758899+01	\N	\N	\N	2	90	0.6	stability	0.15	t	\N	Account unfrozen by admin	t	1	2026-07-20 16:21:43.758899+01	2026-07-20 16:21:43.758899+01
a1b2c3d4-0014-0000-0000-000000000014	group_frozen	success	\N	group_savings	8	medium	2026-07-20 16:21:43.758899+01	\N	\N	\N	2	90	0.6	stability	-0.2	t	\N	Group frozen by admin	t	1	2026-07-20 16:21:43.758899+01	2026-07-20 16:21:43.758899+01
a1b2c3d4-0015-0000-0000-000000000015	group_unfrozen	success	\N	group_savings	8	low	2026-07-20 16:21:43.758899+01	\N	\N	\N	2	90	0.6	stability	0.1	t	\N	Group unfrozen by admin	t	1	2026-07-20 16:21:43.758899+01	2026-07-20 16:21:43.758899+01
a1b2c3d4-0016-0000-0000-000000000016	group_dissolved	success	\N	group_savings	8	medium	2026-07-20 16:21:43.758899+01	\N	\N	\N	2	90	0.6	stability	-0.15	t	\N	Group dissolved by admin	t	1	2026-07-20 16:21:43.758899+01	2026-07-20 16:21:43.758899+01
a1b2c3d4-0017-0000-0000-000000000017	kyc_approved	success	\N	all	6	low	2026-07-20 16:39:15.942574+01	\N	\N	\N	2	90	0.6	engagement	0.15	t	\N	KYC approved by admin	t	1	2026-07-20 16:39:15.942574+01	2026-07-20 16:39:15.942574+01
a1b2c3d4-0018-0000-0000-000000000018	kyc_rejected	failed	\N	all	6	low	2026-07-20 16:39:15.942574+01	\N	\N	\N	2	90	0.6	engagement	-0.15	t	\N	KYC rejected by admin	t	1	2026-07-20 16:39:15.942574+01	2026-07-20 16:39:15.942574+01
a1b2c3d4-0019-0000-0000-000000000019	aml_case_resolved	success	\N	all	7	medium	2026-07-20 16:39:15.942574+01	\N	\N	\N	2	90	0.6	recovery	0.2	t	\N	AML case cleared by compliance	t	1	2026-07-20 16:39:15.942574+01	2026-07-20 16:39:15.942574+01
a1b2c3d4-0020-0000-0000-000000000020	fraud_flag_resolved	success	\N	all	7	medium	2026-07-20 16:39:15.942574+01	\N	\N	\N	2	90	0.6	recovery	0.15	t	\N	Fraud flag resolved by admin	t	1	2026-07-20 16:39:15.942574+01	2026-07-20 16:39:15.942574+01
a1b2c3d4-0021-0000-0000-000000000021	dispute_resolved	success	\N	all	6	low	2026-07-20 16:39:15.942574+01	\N	\N	\N	2	90	0.6	recovery	0.1	t	\N	Dispute resolved by admin	t	1	2026-07-20 16:39:15.942574+01	2026-07-20 16:39:15.942574+01
a1b2c3d4-0022-0000-0000-000000000022	risk_flag_created	success	\N	all	7	medium	2026-07-20 16:39:15.942574+01	\N	\N	\N	2	90	0.6	stability	-0.15	t	\N	Risk flag manually raised by admin	t	1	2026-07-20 16:39:15.942574+01	2026-07-20 16:39:15.942574+01
a1b2c3d4-0023-0000-0000-000000000023	risk_flag_resolved	success	\N	all	7	medium	2026-07-20 16:39:15.942574+01	\N	\N	\N	2	90	0.6	recovery	0.15	t	\N	Risk flag resolved by admin	t	1	2026-07-20 16:39:15.942574+01	2026-07-20 16:39:15.942574+01
a1b2c3d4-0024-0000-0000-000000000024	member_removed	failed	\N	group_savings	8	medium	2026-07-20 16:56:30.680762+01	\N	\N	\N	2	90	0.6	reliability	-0.35	t	\N	Member removed from group for defaulting	t	1	2026-07-20 16:56:30.680762+01	2026-07-20 16:56:30.680762+01
a1b2c3d4-0010-0000-0000-000000000010	transfer_failed	failed	\N	all	8	medium	2026-07-20 17:07:05.403531+01	\N	\N	\N	2	90	0.6	stability	-0.2	t	\N	Deposit failed (provider rejection)	t	1	2026-07-20 17:07:05.403531+01	2026-07-20 17:07:05.403531+01
a1b2c3d4-0011-0000-0000-000000000011	transfer_failed	failed	\N	all	8	medium	2026-07-20 17:07:05.403531+01	\N	\N	\N	2	90	0.6	engagement	-0.2	t	\N	Wallet transfer failed (ledger-level failure)	t	1	2026-07-20 17:07:05.403531+01	2026-07-20 17:07:05.403531+01
b1c2d3e4-0013-0000-0000-000000000013	withdrawal_manual_review_required	pending_review	\N	all	5	high	2026-07-20 21:48:53.848121+01	\N	\N	1000000	2	90	0.6	compliance_gate	0	t	\N	Withdrawal above threshold or from an elevated-risk account — held for manual review, never a hard block	t	1	2026-07-20 21:48:53.848121+01	2026-07-20 21:48:53.848121+01
a1b2c3d4-0001-0000-0000-000000000001	contribution_completed	success	\N	group_savings	10	low	2026-07-20 22:20:35.621494+01	\N	\N	\N	2	90	0.6	reliability	1	t	\N	Contribution paid — reliability confirmed	t	7	2026-07-01 14:09:37.454184+01	2026-07-20 22:20:35.621494+01
a1b2c3d4-0025-0000-0000-000000000025	support_ticket_resolved	failed	\N	all	5	medium	2026-07-21 08:05:06.689889+01	\N	\N	\N	2	90	0.6	reliability	-0.3	t	\N	Chargeback dispute resolved as denied — the claim was found unfounded	t	1	2026-07-21 08:05:06.689889+01	2026-07-21 08:05:06.689889+01
b1c2d3e4-0017-0000-0000-000000000017	utility_manual_review_required	pending_review	\N	all	5	high	2026-07-30 07:53:30.261075+01	\N	\N	100000	2	90	0.6	compliance_gate	0	t	\N	Utility payment above threshold or from an elevated-risk account — held for manual review, never a hard block	t	1	2026-07-30 07:53:30.261075+01	2026-07-30 07:53:30.261075+01
b1c2d3e4-0018-0000-0000-000000000018	group_joined	failed	\N	group_savings	5	medium	2026-08-01 10:54:22.212006+01	\N	\N	\N	2	90	0.6	compliance_gate	0	t	\N	Outstanding Emergency Fund debt in another group — blocks group creation, joining, and becoming a leader until settled	t	1	2026-08-01 10:54:22.212006+01	2026-08-01 10:54:22.212006+01
b1c2d3e4-0019-0000-0000-000000000019	group_health_degraded	failed	\N	group_savings	5	medium	2026-08-01 10:54:22.212006+01	\N	\N	\N	2	90	0.6	compliance_gate	0	t	\N	Repeated Emergency Fund reliance (3+ lifetime debt events) — flags member and notifies group leader, never auto-blocks	t	1	2026-08-01 10:54:22.212006+01	2026-08-01 10:54:22.212006+01
b1c2d3e4-0021-0000-0000-000000000021	transfer_completed	failed	\N	all	3	high	2026-10-04 13:57:39.06841+01	\N	\N	\N	2	90	0.6	compliance_gate	0	t	\N	CBN new-device rule — cumulative external outflow (withdrawal/airtime/data/bill) capped at ₦20,000 for 24 hours after a replacement device activation; internal CHiUBA movements and group contributions are exempt	t	1	2026-10-04 13:57:39.06841+01	2026-10-04 13:57:39.06841+01
\.


ALTER TABLE public.rule_definitions ENABLE TRIGGER ALL;

--
-- Data for Name: system_state; Type: TABLE DATA; Schema: public; Owner: postgres
--

ALTER TABLE public.system_state DISABLE TRIGGER ALL;

COPY public.system_state (id, current_state, reason, changed_by, created_at, updated_at) FROM stdin;
487bf04a-6ca4-4ac5-8879-d73b784153fe	NORMAL	verify script — restoring	81dd9da9-e3c8-4ecc-9d2e-867679237cf5	2026-06-20 15:09:49.49927+01	2026-07-22 10:23:25.909+01
\.


ALTER TABLE public.system_state ENABLE TRIGGER ALL;

--
-- PostgreSQL database dump complete
--

\unrestrict RgfU68XT0T6ZM00bN2hY8Kx2u0qgPFhEMgeXkELMw71nhBJmWSPkccihTXqnN11

