# เชื่อม Facebook Page (Messenger) เข้า Connect

หลังเชื่อมแล้ว แชทที่ลูกค้าทักเพจจะเข้าหน้า Staff ในเมนู **Facebook** และทีมตอบกลับจากหน้า Staff ได้เลย
ข้อความที่ตอบใน Meta Business Suite ก็เข้ามาแสดงในแชทเดียวกัน (ปิด Takeover และจดลงสมุดฝึกให้ด้วย)

## สิ่งที่ต้องมี

| ต้องมี | ใช้ทำอะไร | ได้จากไหน |
|---|---|---|
| สิทธิ์แอดมินของเพจ | ออก token ของเพจ | Facebook Page settings → Page access |
| Meta app (ประเภท Business) | ช่องทางที่ Meta ส่งแชทมาให้ | developers.facebook.com → My Apps → Create App |
| Page access token | ให้ระบบส่งข้อความในชื่อเพจ | แอป → Messenger → API Setup → Generate access tokens |
| App secret | ตรวจว่า webhook มาจาก Meta จริง | แอป → App settings → Basic → App secret |
| App Review: `pages_messaging` (Advanced access) | ให้ตอบลูกค้าทั่วไปได้ ไม่ใช่แค่คนในทีม | แอป → App Review → Permissions and Features |
| Business verification | Meta บังคับก่อนให้ Advanced access | Meta Business Suite → Security Centre |

ก่อนผ่าน App Review แอปอยู่ใน Development mode: รับ-ส่งได้เฉพาะกับคนที่มี role ในแอป (admin / developer / tester)
ใช้ช่วงนี้ทดสอบได้เลยโดยไม่ต้องรอ Meta

## ขั้นตอน

1. สร้าง Meta app แล้วเพิ่ม product **Messenger**
2. Messenger → API Setup → เลือกเพจ → **Generate** คัดลอก Page access token
3. หน้า Staff → ตั้งค่า → เชื่อมระบบ (แอดมิน) → วาง **Facebook Page access token** และ **Meta App secret** → บันทึกและตรวจสอบ
   ระบบตรวจ token กับ Meta ก่อนเก็บ เก็บแบบเข้ารหัส และ subscribe เพจให้เอง
4. ในกล่อง "Facebook Page (Messenger)" คัดลอก **Callback URL** และ **Verify token**
5. แอป Meta → Messenger → API Setup → Configure webhooks → วาง 2 ค่านั้น → Verify and save
6. ติ๊ก subscription fields: `messages` และ `message_echoes`
7. ทดสอบ: ใช้บัญชีที่มี role ในแอปทักเพจ → แชทต้องขึ้นในเมนู Facebook → ตอบจากหน้า Staff
8. ส่ง App Review ขอ `pages_messaging` แล้วสลับแอปเป็น Live

Token ที่ Generate จากหน้า API Setup ของแอปที่ผูกกับ Business ไม่หมดอายุ ถ้าเปลี่ยนรหัสผ่าน Facebook
หรือถอดสิทธิ์แอดมินเพจของคนที่ออก token ต้องออกใหม่แล้ววางทับ

## ข้อจำกัดของ Meta

- **ตอบได้ภายใน 24 ชั่วโมง** นับจากข้อความล่าสุดของลูกค้า เกินนั้นระบบจะแจ้งว่าส่งไม่ได้ ต้องรอลูกค้าทักมาใหม่
  (ขอ feature Human Agent ใน App Review เพิ่มได้ ขยายเป็น 7 วัน — ยังไม่ได้เปิดใช้ในระบบ)
- ข้อความยาวสุด 2,000 ตัวอักษร
- ชื่อและรูปลูกค้าดึงได้เมื่อแอปมีสิทธิ์ ถ้ายังไม่มี การ์ดจะไม่มีชื่อจนกว่าทีมจะกรอก
- ข้อความตอบอัตโนมัติของเพจ (Instant reply / Away message) ถูกนับเป็นคำตอบของคน: ควรปิด
  ไม่อย่างนั้นจะปิด Takeover เองและเข้าสมุดฝึก (ยังต้องผ่านการอนุมัติของแอดมินก่อน AI จะนำไปใช้)
- ลูกค้าคนเดียวที่ทักทั้ง LINE และ Facebook จะเป็น 2 การ์ด (ยังไม่มีการรวมการ์ด)

## ทางเลือก: ตั้งค่าใน Supabase แทนในแอป

ตั้ง function secrets `SIDECAR_FB_PAGE_TOKEN` และ `SIDECAR_FB_APP_SECRET` (ค่าใน dashboard ชนะค่าที่วางในแอป)
แล้ว subscribe เพจเอง: `POST https://graph.facebook.com/me/subscribed_apps?subscribed_fields=messages,message_echoes`
