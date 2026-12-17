# สมุดฝึก AI — ต่อสำเนาไป Google Sheets และ Lark Base

ข้อมูลจริงอยู่ใน Supabase (`sidecar.chat_topics`) ส่วน Sheets และ Lark เป็นสำเนาที่ระบบส่งให้พร้อมกัน
ทุกครั้งที่มีคำถามใหม่ มีคนตอบ หรือมีการอนุมัติ ถ้าปลายทางล่ม ระบบส่งซ้ำเองทุก 15 นาทีจนสำเร็จ
เบอร์โทร อีเมล และเลขยาว (บัญชี บัตร) ถูกปิดก่อนส่งออก

## 1. Google Sheets

1. สร้าง Sheet ใหม่ ตั้งชื่อแท็บว่า `log` แถวแรกใส่หัวคอลัมน์ตามลำดับนี้

   `id | created_at | channel | topic | question | reason | status | answer | answered_by | answered_at | approved_by | approved_at | อนุมัติ`

2. เมนู ส่วนขยาย → Apps Script วางโค้ดด้านล่าง แก้ `KEY` และ `HOOK`
   - `KEY` = "รหัสสำหรับใส่ในสคริปต์ของ Sheet" จากหน้า ตั้งค่า → สมุดฝึก AI
   - `HOOK` = `https://<project-ref>.supabase.co/functions/v1/sidecar/hooks/training`
3. Deploy → New deployment → Web app → Execute as **Me**, Who has access **Anyone** → คัดลอกลิงก์ `/exec`
4. วางลิงก์ในหน้า ตั้งค่า → สมุดฝึก AI → "ลิงก์ Web app ของ Google Sheets" แล้วบันทึก
5. (ส่งผลอนุมัติกลับ) ใน Apps Script → Triggers → Add trigger → `onApprove`, From spreadsheet, **On edit**

```javascript
const KEY = 'วางรหัสจากหน้าตั้งค่า';
const HOOK = 'https://<project-ref>.supabase.co/functions/v1/sidecar/hooks/training';
const COLS = ['id', 'created_at', 'channel', 'topic', 'question', 'reason_label', 'status_label',
  'answer', 'answered_by', 'answered_at', 'approved_by', 'approved_at'];
const APPROVE_COL = 13; // คอลัมน์ "อนุมัติ": พิมพ์ อนุมัติ หรือ ไม่ใช้

function doPost(e) {
  const body = JSON.parse(e.postData.contents);
  if (body.key !== KEY) return out({ ok: false });
  const sheet = SpreadsheetApp.getActive().getSheetByName('log');
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const ids = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 1).getValues().map((r) => String(r[0]));
    const at = ids.indexOf(String(body.row.id));
    const values = [COLS.map((c) => body.row[c] == null ? '' : body.row[c])];
    sheet.getRange(at < 0 ? sheet.getLastRow() + 1 : at + 1, 1, 1, COLS.length).setValues(values);
  } finally { lock.releaseLock(); }
  return out({ ok: true });
}

function onApprove(e) {
  const r = e.range;
  if (r.getSheet().getName() !== 'log' || r.getColumn() !== APPROVE_COL || r.getRow() < 2) return;
  const word = String(e.value || '').trim();
  const status = word === 'อนุมัติ' ? 'approved' : word === 'ไม่ใช้' ? 'rejected' : null;
  if (!status) return;
  const row = r.getSheet().getRange(r.getRow(), 1, 1, COLS.length).getValues()[0];
  UrlFetchApp.fetch(HOOK, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ key: KEY, id: Number(row[0]), status: status, answer: String(row[7] || ''), by: 'Google Sheets' }),
  });
}

function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
```

ผู้อนุมัติแก้คำตอบในคอลัมน์ `answer` ได้ก่อนพิมพ์ "อนุมัติ" ระบบจะใช้คำตอบที่แก้แล้ว

## 2. Lark Base

1. สร้างตารางที่มีฟิลด์ชื่อเดียวกับ `COLS` ด้านบน (ข้อความทั้งหมด, `id` เป็นตัวเลข)
2. Automation → Trigger: **When webhook received** → คัดลอก Webhook URL
3. Action: **Add record** (หรือ Find record by `id` → Update, ไม่พบ → Add) จับคู่ฟิลด์จาก `row.*`
4. วาง Webhook URL ในหน้า ตั้งค่า → สมุดฝึก AI → "ลิงก์ Webhook ของ Lark Base"

ข้อมูลที่ส่งทุกครั้ง:

```json
{ "source": "sidecar", "key": "<sync key>", "shop": "Globallink Estate",
  "row": { "id": 12, "created_at": "…", "channel": "line", "topic": "ราคาและค่าเช่า",
           "question": "…", "reason": "needs_human", "reason_label": "ต้องให้คนตัดสินใจ",
           "status": "answered", "status_label": "รออนุมัติ", "answer": "…",
           "answered_by": "…", "answered_at": "…", "approved_by": null, "approved_at": null } }
```

## 3. เตือนซ้ำ

ตั้งค่า → สมุดฝึก AI → "เตือนซ้ำเมื่อไม่มีคนรับเรื่องภายใน (นาที)" ค่าเริ่มต้น 10
ตัวตรวจทำงานทุก 15 นาที จึงเตือนจริงที่ 10–25 นาที
