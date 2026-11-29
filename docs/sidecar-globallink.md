# Globallink Connect — Sidecar สำหรับ Globallink Estate

Sidecar ชุดเดียวกับของ JAIFU แต่เป็นอีก deployment หนึ่ง: ข้อมูลลูกค้า, secret, LINE OA และ Supabase project
แยกจากกันทั้งหมด ใช้โค้ดชุดเดียวกัน ต่างกันสองอย่าง

| | JAIFU | Globallink |
|---|---|---|
| Profile (`SIDECAR_PROFILE`) | `retail` | `real_estate` |
| Brand (ตอน build UI) | Sidecar (กลาง) | `globallink` — Forest / Coral / Ivory / Sage, Sarabun, โลโก้ทางการ |
| Model เริ่มต้น | `claude-opus-5-5` | `claude-haiku-5-5` (ตาม GBL Connect Blueprint) |

รายละเอียด profile และ brand: [sidecar-contract.md](sidecar-contract.md) หัวข้อ "Profiles and brands"

## สิ่งที่ profile อสังหาเปลี่ยน

- Stage: ใหม่ · รู้ความต้องการ · ส่งทรัพย์แล้ว · นัดดูทรัพย์ · รอมัดจำ · วางมัดจำแล้ว · ปิดดีล · หลุด · สแปม
- การ์ด "ความต้องการ": บทบาท, เรื่องที่ติดต่อ (ฝากขาย / ฝากเช่า / หาซื้อ / หาเช่า / แจ้งปัญหาหลังเช่า / One Stop Service),
  งบประมาณ, ทำเล/โครงการ, ประเภทห้อง, ต้องการย้ายเข้า, รหัสทรัพย์ — Agent เติมจากแชท แอดมินแก้ได้ และช่องที่แอดมินแก้จะถูกล็อก
- "สินค้า" เป็น "ทรัพย์", "ออเดอร์" เป็น "ข้อเสนอ/การจอง" พร้อมมัดจำ; สลิปเทียบกับยอดมัดจำหรือยอดรวม
- ร่างคำตอบของ Agent ไม่ระบุราคา ค่าธรรมเนียม ห้องว่าง หรือการคืนเงิน เว้นแต่ตัวเลขอยู่ในรายการทรัพย์ มิฉะนั้นจะเขียนว่าเจ้าหน้าที่จะยืนยัน
  และทุกข้อความยังส่งโดยคนเสมอ

## Build UI ของ Globallink

```bash
npm run build:brand globallink
```

ได้ `dist/globallink/extension/` (โหลดเข้า Chrome แบบ unpacked), `dist/globallink/globallink-extension.zip`
และ `dist/globallink/staff.html` พร้อมไฟล์ประกอบ สำหรับวางบน hosting ของ Globallink
โลโก้และสีมาจาก `brands/globallink/` ซึ่งคัดลอกจาก Globallink OS / GL CI

## Deploy

Supabase project `gbl-connect` (ref `chhjzarnfmripqvhoclm`) แยกจาก JAIFU · แผนผังทุก project อยู่ใน [supabase-map.md](supabase-map.md)

- [x] Apply migration ทั้งหมดใน `supabase/migrations/` แล้ว
- [x] Deploy function `sidecar` v0.2 (ปิด verify JWT) แล้ว: `https://chhjzarnfmripqvhoclm.supabase.co/functions/v1/sidecar`
- [x] ตั้งค่าร้าน: shop_name "Globallink Estate" และข้อความแจ้งโอนมัดจำ
- [ ] ตั้ง secret ตาม [sidecar-setup.md](sidecar-setup.md) และเพิ่ม `SIDECAR_PROFILE=real_estate`
- [ ] ตั้ง Webhook ของ OA `@fuk5121a` เป็น `<API>/webhook`, ออก token พนักงาน, ใช้ UI จาก `dist/globallink/`

## ใช้บนมือถือ (เว็บแอป)

`dist/globallink/` เป็นเว็บแอปที่ติดตั้งลงหน้าจอโฮมได้ (manifest, ไอคอน Forest, ใส่ API URL ไว้แล้ว พนักงานใส่แค่ token)
`vercel.json` ที่ root build และ host โฟลเดอร์นี้ (`noindex`, ไม่ cache หน้าเว็บ) ไม่มี secret อยู่ในหน้าเว็บ

- iPhone: เปิดลิงก์ใน Safari → แชร์ → เพิ่มไปยังหน้าจอโฮม
- Android: เปิดใน Chrome → เมนู ⋮ → ติดตั้งแอป / เพิ่มลงในหน้าจอหลัก
- ตอบลูกค้ายังตอบในแอป LINE Official Account เหมือนเดิม เว็บแอปใช้ดูการ์ด แก้ข้อมูล จดโน้ต ดูอัลบั้ม ทำข้อเสนอ แล้วกดคัดลอกข้อความไปวางในแชท
- เข้าผ่าน LINE ได้โดยไม่ต้องใส่ token (ไม่บังคับ): สร้าง LIFF app ใน LINE Login channel ชี้มาที่ URL ของหน้า
  ใส่ LIFF ID ที่ `web_app.liff_id` ใน `brands/globallink/brand.json` และ secret `SIDECAR_LIFF_CHANNEL_ID` แล้วกดผูกบัญชีครั้งแรก

## ใช้ร่วมกับบอทหลังการขายและ GBL Connect

LINE channel หนึ่งมี Webhook URL เดียว และ OA `@496zbssb` มีบอทหลังการขาย (Apps Script) ใช้อยู่ มีสองทางให้อยู่ร่วมกัน

- **Sidecar รับ webhook แล้วส่งต่อ:** ตั้ง `SIDECAR_FORWARD_WEBHOOK_URL` เป็น URL ของระบบเดิม Sidecar จะส่งทุก event
  ต่อไปแบบไม่แก้ไข และ Sidecar ไม่ใช้ reply token ระบบเดิมจึงยังตอบลูกค้าได้ตามปกติ
- **ระบบอื่นรับ webhook แล้วส่งต่อมาที่ Sidecar:** เช่น `line-webhook` ของ GBL Connect ส่ง body และ `x-line-signature`
  เดิมมาที่ `<API>/webhook` ไม่ต้องแก้โค้ด Sidecar

การส่งต่อทดสอบกับตัวรับจำลองแล้ว ยังไม่ได้ทดสอบกับ Apps Script จริง

GBL Connect (Blueprint v1.0, 26 พ.ย. 2026) วางตัวเองเป็นเจ้าของ webhook และระบบข้อมูลหลัก โดย Console ของทีมมีกำหนดใน Phase 1
Sidecar ทำหน้าที่ CRM pop-up ข้าง OA Manager ได้ตั้งแต่วันที่แอดมินยังตอบใน OA Manager
ข้อมูลของสองระบบยังไม่เชื่อมกัน: lead ใน Sidecar ไม่ใช่ `contact` / `lead` ของ GBL Connect การรวมเป็นระบบเดียวเป็นงานถัดไปที่ต้องตัดสินใจก่อน

## ทดสอบ

```bash
npm run test:ui:gbl    # UI ธีม Globallink กับ mock API
npm run test:e2e:gbl   # UI ธีม Globallink กับ backend จริงโหมด real_estate
npm run dev:gbl        # API ที่ localhost:8788 พร้อมข้อมูลตัวอย่างอสังหา (token: dev-staff-token)
```
