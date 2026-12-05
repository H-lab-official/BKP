# ส่งต่องาน Seat Collab

อัปเดต 5 ธันวาคม 2026 (Asia/Bangkok) — จำตัวกรองผัง Pixel เต็มจอหลังรีโหลดหรือเปิดใหม่

## MADRIX Patch สำหรับ BETWEEN MY LIPS

- ไฟล์ `deliverables/madrix/PP-KRIT-BETWEEN-MY-LIPS.mpx` บันทึกจาก MADRIX 5 Patch Editor และเปิดจากไฟล์ที่บันทึกซ้ำสำเร็จ หน้าจอ Voxel Map แสดง 10,178 RGB fixtures และ Universe 1–70 บน Matrix 452 × 348 × 1
- ตรวจชื่อและจำนวนตรงตาม Excel ครบ 59 โซนใน 29 กลุ่มผัง จุดในกลุ่มเดียวกันรักษาแถว คอลัมน์ และช่องว่างใน Excel ใช้ Runway เป็นแกนกลาง กลับทิศแถวฝั่ง FOH ให้แถวหน้าของทั้งสองฝั่งอยู่ด้านเวที คงทิศเลขเก้าอี้ในแนวซ้ายไปขวาตาม Excel
- ตรวจตัวอย่างจากหน้าจอ MADRIX `A4-A-1` อยู่ Y144 ฝั่ง FOH และ `A1-A-1` อยู่ Y203 อีกฝั่ง อยู่ด้าน Runway เมื่อเทียบกับแถว N ของแต่ละโซน ภาพ `PP-KRIT-BETWEEN-MY-LIPS-MADRIX-Map.png` อ่านตำแหน่งจาก MPX ที่บันทึกและใส่ชื่อทั้ง 59 โซน
- สร้าง Fixture CSV ใหม่ด้วย `node scripts/export-madrix-map.mjs` โดยเทียบกับ Excel และข้อมูล Seat 90 ที่ Publish แล้ว Universe ของ Patch เรียงตาม C001–C070 และยังต้องเทียบกับ Universe ของพอร์ตจริงก่อนใช้ส่งไฟ

## ส่ง DMX ผ่าน LAN ไป Bluebox หรือ H8 — 4 ธันวาคม 2026

- เส้นทางที่ใช้ตอนนี้คือคอมพิวเตอร์ → LAN → Bluebox → Controller ใช้ `dmx-lan/start-dmx.cmd` เปิดโปรแกรมแยกบน Windows ที่มี Python 3 และ Tk โหมดเริ่มต้น Bluebox ใส่ IPv4 กับ Art-Net Port-Address ของทางออกที่ต่อไป Controller
- รูปยืนยันป้าย Art-Net Ethernet และสายที่ช่อง DMX1 ของ Bluebox ตาราง DIP บนกล่องระบุ OFF/OFF = All Out และ OFF/ON = DMX1–2 Out, DMX3–4 In
- ปุ่ม **ค้นหา Bluebox บน LAN** ใช้ ArtPoll บนเครือข่าย Ethernet ที่เลือก อ่าน IP และค่า Port-Address ของ DMX Out จาก ArtPollReply แล้วเติมค่าจากช่องที่ผู้ใช้เลือก ใช้ UDP 6454 เป็นพอร์ตต้นทางและปลายทางในการส่ง ArtDmx ตามข้อกำหนด Art-Net
- เมื่อใช้ H8 ให้เลือกโหมด H8 ใส่ IPv4 และกำหนด Art-Net Port-Address ตามพอร์ต P1–P6 ทั้งสองโหมดส่ง ArtDmx แบบ Unicast ผ่าน UDP 6454
- มีโหมด RGB Pixels 1–170 และ DMX Slots 1–512 ส่งเฟรมเต็ม 512 สล็อตและส่งค่า 0 ในสล็อตนอกช่วงที่เลือก กดอัปเดตค่า ดับไฟ หรือหยุดส่งได้ มีขั้นตอนใช้งานใน `dmx-lan/README.md`
- ตรวจ UDP loopback ผ่าน 6 แพ็กเก็ต ทดสอบทั้ง RGB, DMX Slots และค่า 0 ตรวจหน้าต่างด้วยการเริ่มส่ง อัปเดตค่า ดับไฟ และหยุดส่งกับตัวรับในเครื่อง
- ยืนยันเครื่องจริงจาก ArtPollReply บนสาย Ethernet ที่เสียบ Bluebox โดยตรง IP `2.0.0.50` ก่อนปรับ DIP กล่องรายงาน `InNode 0` และทั้งสี่ช่องเป็น In หลังตั้ง OFF/OFF และเปิดกล่องใหม่รายงาน `OutNode 0` และ Port-Address ของ DMX1–4 เป็น 0–3 ตามลำดับ
- ทดสอบส่งแบบ Unicast ตรงผ่าน Ethernet ด้วย Npcap เพราะ Ethernet ของคอมใช้ `192.168.3.200/24` และ Bluebox อยู่คนละช่วง กล่องรายงาน `GoodOutputA=0x80` บน DMX1 หลังทดสอบสีแดงที่ Pixel 1 และหลังรอบสีแดง Pixel 1–170 รอบสุดท้ายส่งประมาณ 30 วินาทีและปิดด้วยค่า 0 ผู้ใช้ยืนยันว่าแท่งไฟยังไม่เปลี่ยน ขั้นถัดไปคือตรวจว่าปลายสายเข้า DMX In ของ Controller และ Controller แสดงว่ารับ DMX หรือไม่

## ส่งผัง BETWEEN MY LIPS ไป Seat 90 — 4 ธันวาคม 2026

- **Publish จริงสำเร็จแล้ว** (audit สำรอง #6) ตรวจผ่าน GET จากเว็บเดิม 4 ธันวาคม เวลา 19:59 น. พบ 59 โซน 10,178 ที่นั่ง ใช้ 70 Channel คู่ Channel/Pixel ไม่ซ้ำ 10,178 คู่ และชื่อ ตำแหน่ง ขนาดโซน กับ Channel/Pixel ตรงทุกรายการเมื่อเทียบกับผังที่บันทึกในแอป
- ตรวจหน้าจัดที่นั่งของเว็บเดิมเพิ่มเติมพบว่า editor วางช่องตามลำดับสมาชิกใน `items` จากแถวและคอลัมน์ของกริด ส่วนการตรวจเดิมเทียบตำแหน่งจาก `idIndex` ซึ่งยังตรงกับผังในข้อมูล Seat 90 ตัวอย่าง A1 มีกริด 14×32 แต่ส่งรายการเก้าอี้ 441 ตัว จึงเห็น B1 ของแถว B ชิดช่องแรกในหน้า editor ทั้งที่กริด Excel เว้นช่องแรกไว้ ตัวอย่าง Seat 26 โซน B1 มีรายการครบ 9×14 ช่องและเก็บช่องตัดออกเป็น `ignore=true` งานที่ต้องทำหากจะจัดให้ editor เดิมตรงกับ Excel คือสร้างรายการช่องเว้นไว้ใน payload และพิสูจน์ว่าใช้ตำแหน่งเดิมโดยคงจำนวนที่นั่งจริงและ Channel/Pixel เดิม

- ใน **จัดการงาน → เชื่อมเว็บเดิม / จัด Pixel** เลือกโหมดแก้ไข Seat เดิมและ Seat 90 แล้วสร้าง Preview ตรวจจำนวนโซน ที่นั่ง และ Channel/Pixel ก่อนกด **Publish ไป Seat 90** พิมพ์ `PUBLISH` และยืนยันส่งจริง
- `POST /api/upstream/publish` ใช้เฉพาะ BETWEEN MY LIPS ที่ผูก Seat 90 อยู่ ตรวจ preview token ที่ผูกกับ session ข้อมูล Seat ปลายทาง เวอร์ชันโซน แผน Controller และ payload ที่คำนวณใหม่ โหมดสร้างหรือคัดลอกยังใช้ Preview ตามเดิม
- ก่อนส่งเก็บ Backup ภายในแอปและ audit จากนั้นอ่านผังปลายทางกลับมาเทียบโซน ขนาดกริด ชื่อ ตำแหน่ง และคู่ Channel/Pixel ของที่นั่งที่ใช้งาน หากตรวจครบจะบันทึกสถานะและ Pixel เวอร์ชันที่ส่ง หากตรวจไม่ได้จะแจ้งให้ตรวจเว็บก่อนลองส่งใหม่
- Build ฝั่งเว็บและ Rust ผ่าน Rust unit tests 4/4 และ integration tests 19/19 ผ่าน การทดสอบส่งจริงใช้เว็บจำลอง ครอบคลุม Preview เปลี่ยน Seat เปลี่ยนที่นั่งหรือ Controller หลัง Preview และกรณีเว็บตอบสำเร็จแต่ข้อมูลปลายทางไม่เปลี่ยน


## ตรวจการลงทะเบียน Pixel — 4 ธันวาคม 2026

- เปิด [หน้าติดตามการลงทะเบียน](http://localhost:5173/registration?tag=PP%20KRIT%20BETWEEN) หรือลิงก์ **จัดการงาน → ตรวจการลงทะเบียน Pixel** หลังเข้าสู่ระบบ มีเวลาที่ตรวจ ยอดรวม ยอดแยกโซน และตารางกรองตามสถานะ โซน ที่นั่ง หรือคู่ Channel/Pixel
- ค่าเริ่มต้นรีเฟรช Tag ที่ตรวจอยู่ทุก 30 วินาที ปิดได้จากช่องติ๊ก ถ้าอ่านยอดไม่สำเร็จยังแสดงข้อมูลและเวลาที่อ่านสำเร็จล่าสุด ทดสอบบนหน้าจริงแล้วว่าเวลาขยับเอง ตัวกรองสถานะ/โซน A1 และคำค้น 27/1 คงอยู่ และกดรีเฟรชเองได้ตอนพักอัตโนมัติ
- Tag `PP KRIT BETWEEN` ใช้พิกัดจาก MADRIX ทั้งผังรวมและรายโซน ครบ 59 โซน 10,178 ที่นั่ง แถวหน้าของ A1 และ A4 อยู่ชิด Runway คนละฝั่ง กดโซนหรือ **ดูบนผัง** จากตาราง เปิดตำแหน่งที่นั่งและกดจุดสีเขียวเพื่อดู Channel / Pixel มีปุ่มดาวน์โหลด PNG ทั้งสองมุมมอง
- กด **เต็มจอผัง Pixel** ได้จากผังรวมและผังรายโซน ซูมด้วยล้อเมาส์หรือปุ่ม +/− ลากเพื่อเลื่อน กด **พอดีหน้าจอ** เพื่อคืนมุมมอง หรือกด Esc เพื่อออก เบราว์เซอร์ที่จำกัดการเปิดเต็มจอจะแสดงผังเต็มพื้นที่หน้าต่างแอป
- บันทึกระดับซูมและตำแหน่งลง `localStorage` แยกตาม Tag และผังรวม/โซน เมื่อเข้าเต็มจอในเบราว์เซอร์เดิมจะคืนมุมมองที่บันทึกไว้ กด **พอดีหน้าจอ** เพื่อบันทึกมุมมองเริ่มต้นสำหรับผังที่เปิดอยู่
- หน้าติดตาม `PP KRIT BETWEEN` จำโซนและที่นั่งล่าสุดด้วยชื่อแถวกับเลขที่นั่ง และตรวจว่ามีที่นั่งนั้นในผังปัจจุบัน ถ้าเปิดใหม่จากโหมดเต็มจอ ผังจะกลับมาเต็มพื้นที่แอปพร้อมซูมและตำแหน่งเดิม
- เต็มจอแสดงยอดลงทะเบียนเทียบกับจำนวนที่นั่งทั้งงาน และยอดของโซนที่เปิด ใช้ข้อมูลจากรอบอัปเดตเดียวกับหน้าติดตาม ถ้าอ่านรอบใหม่ไม่ได้จะแจ้งว่ากำลังแสดงยอดล่าสุด
- ผังเต็มจอเลือก **ทั้งหมด / ลงทะเบียนแล้ว / ยังไม่ลงทะเบียน** ได้ทั้งผังรวมและผังรายโซน ตัวกรองเก็บในเบราว์เซอร์แยกตาม Tag และคืนเมื่อรีโหลดหรือเปิดแท็บใหม่พร้อมโซน ที่นั่ง และซูมเดิม ที่นั่งไม่มีสถานะจะแสดงใน **ทั้งหมด** ยอดทั้งงานและรายโซนยังแสดงจากข้อมูลทั้งหมด
- ทดสอบบนหน้าจริง ผังรวมแสดงลงทะเบียนแล้ว 3 จุดหรือยังไม่ลงทะเบียน 10,175 จุด และ A1 แสดง 3 หรือ 438 ที่นั่งตามตัวกรอง ตรวจ A4 ที่ไม่มีที่นั่งลงทะเบียนและยืนยันว่าตัวกรองอยู่ต่อหลังรอบอัปเดต 30 วินาที
- ทดสอบรีโหลดและปิดเปิดแท็บใหม่ กลับเข้า A1 แถว C ที่นั่ง 7 โดยอัตโนมัติที่ 125% และตำแหน่งเดิม แถบยอดขึ้น 3 / 10,178 ทั้งงาน และ 3 / 441 ใน A1 เวลาตรวจขยับจาก 01:18:05 เป็น 01:18:35 โดยคงซูมและที่นั่งที่เลือก
- ทดสอบทั้งรีโหลดและปิดแล้วเปิดแท็บใหม่ ผังรวมที่ 156% และ A4 ที่ 125% คืนตำแหน่งที่ลากไว้ตรงกัน ส่วน A6 ที่ยังไม่ได้ปรับอยู่ที่ 100% การอัปเดตข้อมูลอัตโนมัติทุก 30 วินาทียังคงมุมมองและที่นั่งที่เลือกไว้ระหว่างเปิดหน้า
- เมื่อแก้ผังใน MADRIX ให้บันทึกไฟล์ MPX แบบไม่บีบอัดที่ `deliverables/madrix/PP-KRIT-BETWEEN-MY-LIPS.mpx` แล้วรัน `python scripts/import-madrix-registration-layout.py` และ `npm run build` เพื่ออัปเดต `frontend/src/data/madrix-registration-layout.json` ตัวนำเข้าตรวจจำนวน ตำแหน่งซ้ำ และขอบเขต Matrix
- สถานะสดจับคู่กับพิกัดด้วยโซน–แถว–เลขที่นั่ง เมื่อรีเฟรชจะคงโซนและช่องที่เลือก รายการที่จับคู่ไม่ได้ยังอ่านจากตารางได้ Tag อื่นยังใช้ตารางได้และแสดงข้อความเมื่อยังไม่มีผังที่ผูกไว้
- ตรวจบนหน้าจริงพบที่นั่งครบ 59 โซน 10,178 จุด มีจุดลงทะเบียน 3 จุดใน A1 จับคู่ได้ครบทุกรายการ เปิด C7 จากตารางแล้วเห็น Channel 27 / Pixel 70 ที่พิกัด MADRIX (109, 209) เวลาตรวจขยับเองหลัง 30 วินาทีและคง C7 ไว้ ตรวจแถว A และ N ของ A1 และ A4 ยืนยันว่าหันเข้าหา Runway ทั้งสองฝั่ง
- อ่านผ่าน `GET /api/proxy/pixel?tag=...` โดยส่ง Tag ตามที่กรอก หน้า Pixel ใช้ `isBurn` แสดงสถานะระดับที่นั่ง ค่า true แสดงลงทะเบียนแล้ว ข้อมูลที่ API ส่งกลับระบุที่นั่งและอุปกรณ์
- ทดสอบหน้าจริงและดาวน์โหลด CSV สำเร็จทั้งสรุป 59 โซนและรายที่นั่งตามตัวกรอง ไฟล์ `deliverables/pixel-registration-zones-2026-12-04.csv` และ `deliverables/pixel-registration-seats-2026-12-04.csv` มี Tag และเวลาที่อ่านข้อมูล ใช้เป็นภาพ ณ เวลาที่ตรวจ

## แก้การเชื่อมต่อ H8 / เส้นอ้อม / รหัสและเอกสารพิมพ์ — 3 ธันวาคม 2026

- คลิก H8 บนผังหลัก เปิดตัวเลือก P1–P6 เปลี่ยน Controller ได้ทั้งหน้า main และ Wiring / 3D, มี Preview ก่อนยืนยันเมื่อใช้ dropdown; เลือกตัวที่ต่อที่อื่นอยู่จะสลับ Controller เก่ากลับไปช่องต้นทาง จึงคงการเชื่อมต่อครบและไม่ซ้ำ เลือกไม่เชื่อมต่อได้และแจ้งจำนวนที่ยังไม่ได้ต่อ พอร์ต 7–8 สำรอง
- ขณะเลือก H8 อยู่ ลาก Controller บนผังไปทับ Controller เดิมที่ H8 นี้ดูแล **หรือช่อง P1–P6 ในแผง** เพื่อสลับทันที ไม่ย้ายตำแหน่ง RF; มี ghost/ไฮไลต์ช่อง/ข้อความผลลัพธ์ วางนอกเป้าหมายไม่แก้ข้อมูล ถ้าไม่ได้เลือก H8 การลาก Controller ยังย้ายตำแหน่ง RF ตามพฤติกรรมเดิม
- ย้าย/สลับปลายสายจะล้าง via และ surveyed ของสายที่เปลี่ยน เพราะเป็นเส้นทางคนละปลายแล้ว; จุดที่ไม่ได้แก้ยังอยู่ กด **บันทึก Wiring** เพื่อเก็บ localStorage ใช้ร่วมกับหน้าร่าง 3D มีปุ่มแสดง Controller ทั้งหมดในแผง
- เพิ่ม Filter **รูปแบบเส้นบนผัง**: เส้นตรง (ทับโซนได้) / อ้อมช่องว่าง (หลบโซน) ใช้กับสาย H8, LAN และเส้นคู่เสี่ยง RF บน main 2D; คำนวณเส้นมุมฉากจากช่องว่างหลบโซน/Runway/เวที/FOH/จอ ระยะเผื่อขอบ 2.5 หน่วยภาพ จัดมุมเส้นมน และ cache เส้นทาง
- เส้นอ้อมอนุญาตช่วงสั้นเข้า–ออก endpoint ที่อยู่ในโซน ไม่วิ่งทะลุโซนอื่น เป็น **display routing เท่านั้น** ไม่เขียนทับ via ที่สำรวจ ไม่เปลี่ยนผลความยาวสาย และยังไม่ได้ใช้โหมดเส้นนี้ในหน้า 3D ค่า scale/maxCable/maxLan ยังไม่ยืนยัน
- Controller บนผังใช้รหัส **C056-CH 21** จาก CTRL-056 / channel 21 ในแอป ไม่ใช่เลข serial ฮาร์ดแวร์
- แถบผังมี **พิมพ์ / Export** รวม PNG/PDF ผังเดิมและหน้า Preview พิมพ์ มี 5 ประเภท: ผังรวม, ผังที่นั่งแยกรายโซน (จากกริด/items จริง พร้อมเลขที่นั่งและ Channel/Pixel), ป้าย Controller (มีโซน/H8/พอร์ต), ตาราง H8/พอร์ต, รวมเอกสารทั้งหมด
- เลือกขอบเขตทุกโซน, ฝั่งบน/ล่าง Runway หรือรายโซน; เอกสารพิมพ์สร้างจากข้อมูลทั้งงานตามขอบเขตที่เลือก ไม่ใช้ subset จาก Filter หน้าจอโดยไม่แจ้ง ส่วน PNG/PDF ผังเดิมใช้ Filter ที่กำลังเห็น
- ชุดรวมปัจจุบัน 75 แผ่นเนื้อหา: ผังรวม 1 + 59 โซน + ป้าย 70 Controller 3 หน้า (24 ป้าย/หน้า) + H8 12 หน้า A4 แนวนอน; มี Preview และปุ่มเปิด print dialog/Save as PDF ของเบราว์เซอร์ พร้อมดาวน์โหลด HTML standalone
- ไฟล์ดาวน์โหลดจาก UI: `deliverables/between-my-lips-controller-labels-2026-12-03.html` และ `deliverables/between-my-lips-print-complete-2026-12-03.html` เป็นข้อมูลร่าง ณ ตอนส่งออก เปิดใน Chrome/Edge แล้ว Print ได้ มี print CSS; ไม่ได้สั่งพิมพ์ลงเครื่องพิมพ์จริงในรอบตรวจนี้
- ตรวจ UI: dropdown swap/ยกเลิก/บันทึกและ reload ผ่าน, drag ทับ marker และทับช่อง select ผ่าน, เปรียบเทียบพิกัด RF ก่อน–หลังลากเท่ากัน; คืน Controller ที่ทดลองเป็นค่าก่อนตรวจแล้ว **ไม่บันทึกหรือ reset แผน RF ที่ผู้ใช้ยังแก้อยู่**; ตรวจสายอ้อมจริง 70 เส้นไม่มี points ว่าง; Preview ป้าย/A1 441 ที่นั่ง/ฝั่งบน H8 6 หน้า/รวม 75 หน้า และดาวน์โหลด HTML สำเร็จ
- `npm run build` ผ่าน; `node --test tests/wiring-model.test.mjs tests/venue-routing.test.mjs tests/venue-print.test.mjs` **13/13 ผ่าน** ครอบคลุมการสลับ/ถอด/ย้าย/พอร์ตสำรอง/ปลายซ้ำ, 70 สาย Controller+12 LAN หลบโซนที่ไม่ใช่ endpoint, ไม่แก้ source และการเลือกพิมพ์/ครบ75หน้า/escape ข้อความ
- ไฟล์ใหม่: `h8-connection-model.ts`, `h8-connections.tsx`, `venue-routing.ts`, `venue-print-model.ts`, `venue-print.tsx`; ส่วนผูก UI อยู่ `venue-plan.tsx`, `controller-overlay.tsx`, `venue-wiring.tsx`, `wiring-planner.tsx`
- ข้อจำกัดเดิมยังใช้: Wiring เป็น local draft ไม่รวมฐานข้อมูลทีม/Backup หลัก, ความสูง Arena เป็นสมมุติฐาน, ยังไม่ Publish เว็บเดิม; งานที่ควรทำต่อคือ Wiring DB/version/history+Backup และสำรวจทางเดิน/สเกล/สายจริง

## ปรับพื้นที่ทำงานและผังรวม — 3 ธันวาคม 2026

- ผู้ใช้แก้เกณฑ์แบ่งฝั่ง: **ใช้ Runway Stage เป็นเส้นแบ่งบน/ล่างตามภาพ** ไม่ใช่ซ้าย/ขวา; เส้นกึ่งกลาง y=380 (Runway y=349..411)
- แผนใหม่มีฝั่งบน (A4–A6/ด้าน FOH) 35 Controller → H8-T01..T06 → LAN-TOP; ฝั่งล่าง (A1–A3) 35 Controller → H8-B01..B06 → LAN-BOTTOM; รวม 12 H8 ใช้พอร์ต 1–6 จำนวน 70 เส้น การจัดเริ่มต้นไม่แบ่งกลุ่มข้าม Runway
- `arrangeH8` จัดตาม y ของ Controller ปัจจุบัน ถ้าย้าย Controller ข้ามเวทีในภายหลัง การจัดใหม่อาจต้องใช้ H8 เกิน 12 จากการปัดขึ้นแยกฝั่ง ต้องดูจำนวนจริง UI ไม่อ้างว่าสายติดตั้งได้โดยไม่สำรวจ
- รวม H8/Hub/สายบน **ผังเวทีหลัก** แล้ว ลาก H8 และ Hub ได้บน camera เดียวกับ RF; สายอ้างอิงตำแหน่ง Controller ที่เห็นอยู่; บันทึก Wiring ใช้ localStorage เดียวกับหน้า Wiring / 3D พร้อม event แจ้งโหลดร่างล่าสุด
- Filter ซ่อน/แสดงโซน, Controller/Channel, H8, Hub, สาย H8→Controller, สาย LAN และคู่เสี่ยง RF สีชมพู; กรองบน/ล่าง Runway, ราย H8, รายโซน หรือแสดงรวมทั้งหมดได้ เลือกคู่เสี่ยงไม่วาดเส้นไป Controller ที่ถูกกรองออก
- ปรับ Workspace ให้เน้นพื้นที่ผัง: header 48px, งานที่เลือกกับเมนูจัดการงานอยู่ด้านบน; Import/Copy/Preview/Publish/ลิงก์ Backup+History อยู่ในแผงจัดการงานที่เปิดเมื่อต้องใช้; sidebar โซนพับตั้งต้น เปิดด้วยปุ่มโซน; ตัดข้อมูลหัวซ้ำและแถบ legend ที่ไม่เกี่ยวกับ overview
- Filter และ Channel/แผนทีมเป็นเมนูพับบน toolbar ของผัง ไม่กินความสูง canvas; คลิกผังปิดเมนู; เปิดได้ครั้งละเมนู ส่วน Export/Zoom/เต็มจอยังอยู่ตรงหน้า; เมนูและ sidebar แยกจากเต็มจอ presentation เดิม
- ตรวจ UI จริงที่ localhost: ผังขยายจากกรอบเล็กเป็นเกือบเต็มพื้นที่, Filter บน/ล่างได้ฝั่งละ 35 Controller/6 H8/1 Hub, ราย H8 ได้ 6 Controller/1 H8, กรองโซนที่ไม่เกี่ยวข้องได้ 0; เปิดสายได้ครบ 35 เส้น+LAN 6 เส้นต่อฝั่ง; ลาก H8 บนผังหลักแล้วตำแหน่งอัปเดตและแสดงว่ายังไม่บันทึก (ร่างทดสอบการลากไม่ได้บันทึกทับ)
- ตรวจเมนูจัดการงาน/Import/Preview/Publish ยังเข้าถึงได้และ Publish ยังปิด, sidebar และการเข้า A1/กลับผังรวมทำงาน, หน้า 3D อ่านแผน Runway ใหม่ตรงกัน, เต็มจอแสดงอุปกรณ์/สายครบ
- บันทึกการแปลงร่างตาม Runway จริงในเบราว์เซอร์แล้ว และส่งออก `deliverables/between-my-lips-wiring-runway-2026-12-03.json` จาก UI (ไฟล์ Arena 2 ธ.ค. เป็นร่างแบ่งซ้าย/ขวาเก่า เก็บไว้เป็นหลักฐาน ห้ามอ้างว่าเป็นรุ่น Runway)
- Export PNG ผังรวมจาก UI ผ่าน: `deliverables/between-my-lips-combined-wiring-2026-12-03.png` 3600×2310 มี 70 Controller / 12 H8 / 2 Hub / 70 สาย Controller / 12 สาย LAN ตาม Filter ที่เปิด
- Build ผ่าน และ Wiring tests **7/7 ผ่าน** เพิ่มทดสอบแบ่ง Controller ตามเส้น Runway, Filter ฝั่ง/ราย H8/โซน/กรณีไม่มีผลลัพธ์; ไม่มี migration ฐานข้อมูลหรือ Publish
- โค้ดเพิ่ม `venue-wiring.tsx` (local draft hook/markers), `wiring-scope.ts` (pure filtering); แก้ `venue-plan.tsx`, `workspace.tsx`, `wiring-topology.ts`, `wiring-model.ts`, `wiring-planner.tsx`
- ข้อจำกัด Wiring เดิมยังใช้: local draft เท่านั้น ไม่รวม DB backup/ทีม, ระดับ Arena สมมุติ, scale/maxCable/maxLan ยัง null

## เพิ่มงาน Wiring — 2 ธันวาคม 2026

- ผู้ใช้ยืนยัน H8 มี 8 ช่องต่อ Controller แต่ใช้เพียง 6 ช่อง/เครื่อง; มี 12 H8 (อาจเพิ่มได้); LAN รวมเข้า Hub ซ้าย/ขวาฝั่งละตัว
- Controller 70 ตัวต้องใช้ขั้นต่ำ **ceil(70/6) = 12 H8**: รองรับ 72 Controller เหลือ 2 ช่องใช้งาน และสำรองช่อง 7–8 รวม 24 ช่อง
- เปิดงาน BETWEEN MY LIPS → **Wiring / 3D** → **จัด H8 12 ตัว + Hub สองฝั่ง** จะสร้าง H8-L01..L06 / H8-R01..R06, LAN-L/LAN-R และสาย Controller 70 เส้น พอร์ต 1–6 ครบไม่ซ้ำ เลือกกลุ่มจากตำแหน่งผังและค่าต่างระดับโดยประมาณ ไม่ใช่คำตอบที่ยืนยันหน้างาน
- ลาก H8 และ Hub LAN ใน 2D หรือปรับ X/Y/Z, เลือก Hub ปลายทางแต่ละ H8, ปรับเลขพอร์ต/เพิ่มจุดเลี้ยวสาย Controller และระบุความสูงจุดเลี้ยวได้ สายอัปเดตตามตำแหน่ง; การย้าย H8 ยกเลิกสถานะสำรวจสายที่เกี่ยวข้อง
- มี 3D จำลองหมุน/ปรับมุมก้ม, แสดงขั้นและเก้าอี้ของโซนที่เลือกตามกริดเดิม, ขยายโซนใน 2D, เต็มจอ Wiring/Escape, สลับดูสายทั้งหมดหรือ H8 ที่เลือก
- ผู้ใช้ไม่มีระดับจริงและอนุญาตให้กำหนดแบบ Arena: A/B/C พื้น 0m ราบ; D พื้น 0.6m +0.18m/แถว; E 3m +0.20; F 4m +0.22; G 5m +0.22; H 6m +0.25 เป็น **สมมุติฐาน** ทั้งหมด ไม่ใช่ระดับสำรวจสถานที่ UI มีป้ายชัดเจน; ปรับแยกโซน/Controller/H8 ได้
- ร่างปัจจุบันสร้างและกดบันทึกแล้วในเบราว์เซอร์ทดสอบ มี 12 H8 / 2 Hub / 70 สาย / 59 โปรไฟล์ระดับ ตรวจลาก H8/Hub, 3D และบันทึกแล้ว reload กลับมาครบ
- **Wiring เก็บ localStorage เท่านั้น** คีย์ `seatcollab.wiring:between-my-lips-2026`; กดบันทึกร่างเพื่อเก็บการแก้ไข มีส่งออก/เปิด JSON ที่ตรวจรูปแบบ ไม่มี API เขียน Wiring; ยังไม่แชร์ทีมและไม่รวม Backup ฐานข้อมูลหลักเดิม
- ไฟล์ร่างที่ส่งออกจาก UI จริง: `deliverables/between-my-lips-wiring-arena-2026-12-02.json` ครบตำแหน่ง/ระดับ/กลุ่ม/พอร์ต/Hub ปลายทาง เปิดร่างนี้ในเบราว์เซอร์อื่นแล้วกดบันทึกได้
- **ข้อจำกัดที่เหลือ:** ผังเดิมเป็น schematic ไม่ใช่มาตราส่วนจริง; scale, maxCable, maxLan ยังเป็น null จึงแสดงความยาวไม่ทราบ ไม่ได้ใส่ค่า 0 แทนข้อมูลที่ขาด; ต้องสำรวจทางเดิน/ช่องผ่าน/ระยะสายก่อนสรุปจำนวน H8 ติดตั้งจริง จุดเลี้ยว LAN รองรับใน JSON แต่ยังไม่มี editor LAN waypoint ใน UI
- 3D เป็น SVG projection จากโซน/แถวสมมุติ ไม่ใช่โมเดลอาคารหรือระบบหลบสิ่งกีดขวาง ช่วงต่างระดับที่ร่างสายอาจต้องเดินอ้อมจริง
- งานรอบนี้ไม่แก้ Controller RF ตำแหน่ง/Channel ในฐานข้อมูล, Pixel หรือเว็บเดิม ไม่ Publish
- ตรวจแล้ว: `npm run build` ผ่าน; `node --test tests/wiring-model.test.mjs` **6/6 ผ่าน** (ความจุ, สายสามมิติ/จุดเลี้ยว/เผื่อสาย, unknown, พอร์ตชน/Controllerซ้ำ, import validation, Arena+70 Controller+12 H8+2 LAN); UI ตรวจใน localhost จริง และส่งออก JSON กลับมาตรวจ parser สำเร็จ
- โค้ดหลัก `frontend/src/wiring-planner.tsx`, `wiring-model.ts`, `wiring-arena.ts`, `wiring-topology.ts`; geometry แยกเป็น `venue-geometry.ts` แล้ว re-export เดิมจาก `venue-layout.tsx`; ทางเข้าที่ `workspace.tsx`
- ทำต่อได้: สำรวจสเกล/ทางเดินและสเปกสายจริง, เพิ่ม LAN waypoint editor, บันทึก Wiring ลง DB+version/history+SSE และรวม Backup/Restore Preview ก่อนอ้างว่าแผนทีมตรงกัน แพ็ก ZIP 25 พ.ย. ด้านล่างยังเป็นรุ่นก่อน Wiring

## สถานะระบบก่อนเพิ่ม Wiring (25 พฤศจิกายน 2026)

- แอปรันที่ `http://localhost:5173/?seat=between-my-lips-2026` (backend process ล่าสุด PID 5620; ตรวจ process อีกครั้งก่อนใช้งาน)
- สร้าง **Seat 90 · PP KRIT BETWEEN MY LIPS** ใหม่บนเว็บเดิมแล้ว และตรวจ GET กลับว่ายังว่าง: 0 โซน / 0 ที่นั่ง / maxChannel 80
- ผูกงานภายในกับ Seat 90 และบันทึก Pixel **10,178 ที่นั่ง / 70 Controller** ในฐานข้อมูลแอปแล้ว; มี 10,178 คู่ Channel/Pixel ไม่ซ้ำ, Pixel ไม่เกิน 170
- **ยังไม่ Publish ผัง/Pixel ขึ้นเว็บเดิม**; persistent write บนเว็บเดิมมีเฉพาะการสร้าง Seat ว่างใหม่นี้ ไม่ได้ทับ Seat 89
- แผนตำแหน่ง/Channel ปัจจุบันยังเป็น V3 / ประวัติ 3 เวอร์ชัน; Pixel apply ไม่แก้แผน Controller
- สำรองก่อนจัด Pixel = #4; สำรองหลังจัด Pixel = #5, `deliverables/seat-collab-backup-2026-11-25-pixels.json` ผ่าน Restore ในฐานข้อมูลทดสอบแยก ครบ 163 โซน / 70 Controller / ประวัติ 3 เวอร์ชัน รวม Pixel และ metadata การผูกปลายทาง
- หน้าเชื่อมเว็บเดิมทั้ง 3 โหมดตรวจแล้ว: งานปัจจุบัน 59 โซน / 10,178 ที่นั่ง; copy จาก Seat 89 = 48 โซน / 9,579 ที่นั่งแบบ Preview เท่านั้น
- เต็มจอเปิดผังพอดีจอ ซ่อนแผงทั้งหมด; Escape คืน camera เดิม; PNG 3600×2310 และ PDF A3 แนวนอน 1 หน้า ดาวน์โหลดและเปิดภาพตรวจแล้ว ไม่ตัดขอบ
- Latest frontend build / Rust build ผ่าน; security integration **18/18 ผ่าน**, รวม mock API ที่สร้างสำเร็จแต่คืน ID 0 และตรวจค้น ID กลับโดยไม่ POST ซ้ำ
- ผลตรวจข้อมูลจริง: `deliverables/upstream-connection-receipt.json` ยืนยันชื่อ/ตำแหน่งเดิมและงานอื่นไม่เปลี่ยน, ที่อยู่ Channel/Pixel ไม่ซ้ำครบ, เว็บเดิม Seat 90 ยังว่าง
- ไฟล์ส่งต่อ: `deliverables/seat-collab-react-rust-2026-11-25.zip` (source + build + HANDOFF, ไม่มี .env), backup หลัง Pixel ข้างต้น, `deliverables/seat-between-my-lips-2026-existing-preview.json`, และตัวอย่าง PNG/PDF `deliverables/between-my-lips-venue-controllers.*`

## เป้าหมายและข้อกำหนดล่าสุด

- แอป React / Vite / TypeScript / Tailwind; backend Rust / Axum / SeaORM; PostgreSQL ใน Docker
- งาน `between-my-lips-2026` แยกจากงานเก่า: 59 โซน / 10,178 ที่นั่ง / 70 Controller, ไม่เกิน 170 ตัวต่อ Controller
- ช่องสัญญาณ Controller 1–80; คู่ที่อยู่ใกล้กันเว้นอย่างน้อย 10 เลข (เป้าหมาย 16) ตำแหน่งในผังเป็นหน่วยภาพ ไม่ใช่เมตรหรือผลวัด RF
- ผู้ใช้ยืนยันว่า Pixel หมายถึงเลข ID ของแท่งไฟภายใต้ Channel ของ Controller และอนุญาตให้เริ่มจัด Pixel แล้ว
- การเชื่อมเว็บเดิมต้องมี 3 โหมด: สร้างใหม่จากงานในแอป, คัดลอก Seat เว็บเดิมเป็น Seat ใหม่, แก้ไข Seat เดิมด้วยงานในแอป
- **ยังไม่ Publish ผังจริง**; ทุกโหมดต้องมี Preview ผู้ใช้อนุญาตให้สร้าง Seat ใหม่ได้ และสร้าง Seat 90 ว่างไว้แล้ว
- เพิ่มเต็มจอผังโดยไม่มีแผงบัง พร้อม Export PNG / PDF และคืนมุมมองเดิมเมื่อออกจากเต็มจอ
- ผู้ใช้ขอเอกสาร Markdown นี้เพื่อให้คนอื่นทำต่อได้

## ทำเสร็จและตรวจแล้วก่อนรอบล่าสุด

- Login / บัญชีทีม / audit / สำรองและ Restore โซนทั้งหมด
- นำเข้า Excel พร้อมชื่อและตำแหน่งที่นั่งเดิม; ผังเวทีทุกโซน; ซูม ลาก และจำมุมมอง
- แสดง Controller 70 ตัว ย้ายตำแหน่ง แก้ Channel คำนวณคู่เสี่ยง และจัด Channel อัตโนมัติ
- เก็บตำแหน่ง / Channel ใน `controller_plans`; ประวัติเต็มใน `controller_plan_revisions`; optimistic version / SSE / history restore
- ฐานข้อมูลจริงล่าสุดก่อนรอบนี้: แผน Controller V3, ประวัติ 3 เวอร์ชัน; CTRL-001 = CH 27, X 415 / Y 450.3333333333333
- Backup v2 รวมโซน แผน Controller ต้นแบบ และประวัติทั้งหมด พร้อม checksum; Restore รวมประวัติเดิม สร้างเวอร์ชันใหม่ และสำรองก่อนทำใน transaction เดียว
- รองรับ backup v1 โดยคง Controller ปัจจุบัน
- Preview ก่อน Restore มีตารางเดิม→ใหม่ และผังรวมที่ไฮไลต์เครื่องเปลี่ยน/เพิ่มใหม่ จุดเดิมและเส้นไปจุดใหม่; คลิกดูรายละเอียด ซูมและลากได้
- Preview guard ตรวจการเปลี่ยนข้อมูลภายใต้ lock ก่อน Restore
- ไฟล์จริง `deliverables/seat-collab-backup-2026-11-25-controllers.json` (~66 MB) ผ่าน Restore ในฐานข้อมูลแยก: 163 โซน / 70 Controller / 3 ประวัติ
- รอบก่อนหน้า frontend build, Rust unit 4, security integration 17, controller tests 8 ผ่าน และตรวจ UI Preview แบบมีการเปลี่ยนตำแหน่ง/Channel แล้ว โดยไม่ Restore ฐานจริง

## รายละเอียดงานรอบล่าสุดที่ทำแล้ว

### เชื่อมเว็บเดิมและ Pixel

- `backend/src/pixel_stage.rs`: จัด Pixel ตาม `zoneLoads` ของต้นแบบ Controller เรียงที่นั่งตาม `pos` ภายในโซน ต่อเลข Pixel ข้ามโซนภายใต้เครื่องเดียว ไม่เกิน 170 และห้ามคู่ Channel/Pixel ซ้ำ
- `POST /api/upstream/preview`: preview อย่างเดียวแม้ส่ง `confirm=PUBLISH` หรือ `dry_run=false`; ไม่มีเส้นทาง POST ไปเว็บเดิมใน Preview
- โหมด `new`: payload ID 0 / model null จากผังปัจจุบันพร้อม Pixel ที่คำนวณ; ยังไม่สร้าง Seat
- โหมด `existing`: ใช้ model/name ของปลายทางจริง; แสดงโซนเพิ่ม/ทับ/จะหาย; ไม่ใช้ model จากงานต้นทาง
- โหมด `copy`: อ่าน Seat ต้นแบบจากเว็บเดิม คงข้อมูลผัง/Channel/Pixel แต่ล้าง ID ของ Seat/โซน/รายการ เพื่อ Preview สำเนาใหม่; ยังไม่สร้างสำเนาจริง
- `POST /api/controller-pixels/apply`: บันทึก Pixel **ในแอปเท่านั้น**, ตรวจ zone/controller version, lock, สำรองก่อนทำ และ audit; ส่ง `targetSeatId` ได้เพื่อเก็บการผูกปลายทางใน `zone_data.project.upstreamTargetSeatId`
- `POST /api/upstream/targets`: ผู้ดูแลสร้าง **Seat ว่าง** (0 โซน) แยกจาก Publish; ตรวจชื่อซ้ำ, advisory lock ตามชื่อ, login ด้วย env, audit และอ่านกลับตรวจ ID; ทดสอบกับเว็บจริงแล้วสร้าง Seat 90 สำเร็จ
- ข้อสังเกตจากเว็บจริง: POST สร้าง Seat สำเร็จแต่ไม่คืน ID ในรูปแบบที่คาด ระบบแจ้งให้ตรวจรายการ จึง refresh GET พบ Seat 90 โดยไม่ได้ POST ซ้ำ แล้วแก้โค้ดให้ค้นชื่อในรายการเมื่อ API คืน ID 0/ไม่มี ID และเพิ่ม mock test ครอบคลุมแล้ว
- `frontend/src/upstream-preview.tsx`: UI 3 โหมด เลือก Seat / ตั้งชื่อ, แสดงช่วง Pixel, ค้นหา/แบ่งหน้ารายที่นั่ง, ดาวน์โหลด Preview พร้อมข้อมูล Controller และพิกัด, บันทึก Pixel ในแอป, สร้าง Seat ว่างแยก
- ปุ่มเปิดอยู่ใน workspace งาน BETWEEN MY LIPS: `เชื่อมเว็บเดิม / จัด Pixel`
- ปุ่ม Publish เดิมของงานภายในยังปิดอยู่
- Dockerfile แก้ให้ backend build ได้อ่าน `frontend/src/data` ที่ Rust include_str ใช้

### เต็มจอและ Export

- `frontend/src/venue-plan.tsx`: เต็มจอ native พร้อม fixed fallback, ซ่อน header/panel/legend, เครื่องมือซ่อนมุมขวาบน; Escape ออกและคืน camera เดิม; ป้องกันลากแก้ Controller หรือเปิดโซนขณะนำเสนอ
- `frontend/src/venue-export.ts`: ส่งออก SVG ผังทั้งหมดเป็น PNG 3600×2310; PDF A3 แนวนอนฝัง PNG (ภาพ ไม่ใช่ vector) ผ่าน `pdf-lib` แบบ dynamic import
- Export ถอด camera transform เพื่อไม่ตัดผังตามซูม และใช้ชั้น Controller/คู่เสี่ยง/ไฮไลต์ตามที่แสดงอยู่
- `frontend/src/styles.css`: presentation selectors ซ่อนแผงรอบผัง
- `frontend/src/venue-layout.tsx`: geometry/เวทีใช้ร่วมกันระหว่างผังหลักและ Restore Preview
- `npm run build` ล่าสุดผ่านแล้ว; คลิกเต็มจอ / ดาวน์โหลด PNG และ PDF / render PDF เป็นภาพตรวจแล้ว

## ผลทดสอบรอบล่าสุด ณ ตอนเขียน

- Rust cargo check / build และ frontend build ผ่าน
- `tests/security.test.js` เพิ่มเคส 3 โหมด Preview, ปฏิเสธ target ID ผิด, metadata spoof, Pixel 10,178 ที่นั่ง/70 เครื่อง ไม่ซ้ำ, duplicate Channel, stale version, local apply/safety backup, permission และสร้าง Seat ว่างผ่าน mock เท่านั้น
- ชุดทดสอบจบแล้ว **18/18 ผ่าน** (process test ไม่มีงานค้าง)
- Pixel บันทึกในฐานจริงของแอปแล้ว; เว็บเดิมสร้าง Seat ว่าง 90 เท่านั้น ไม่ส่งผังจริง

## งานถัดไป / สิ่งที่ยังไม่ได้ทำ

1. **Publish จริงยังไม่ได้ทำและยังไม่มีคำอนุญาต** หากผู้ใช้สั่งภายหลัง ให้เพิ่ม workflow ยืนยัน/guard เฉพาะ 3 โหมดนี้ อ่าน backup ของ Seat ปลายทางก่อนเขียน และตรวจผลอ่านกลับ อย่าเปิดปุ่มส่งจริงโดยข้าม Preview
2. การคัดลอกในหน้าเชื่อมต่อขณะนี้เตรียม Payload เท่านั้น ยังไม่ POST สร้าง Seat ที่มีผังสำเนา เพราะผู้ใช้สั่งไม่ Publish จริง
3. ตรวจ RF/ตำแหน่งหน้างานก่อนใช้งานจริง แผน V3 ปัจจุบันยังมี 28 คู่เสี่ยงในแบบจำลองระยะ 200 หน่วย; จำนวนนี้ไม่ใช่ผลวัด RF
4. หากแก้ Channel หลังจัด Pixel ให้ Preview/บันทึก Pixel ใหม่ มี controllerPlanVersion บอกฐานที่ใช้ แต่การลาก/แก้ Channel ในผังไม่แก้ Pixel อัตโนมัติ
5. การจัด Channel อัตโนมัติแบบ reuse กับการบังคับคู่ Channel/Pixel ไม่ซ้ำยังต้องตัดสินวิธีใช้งานร่วมกัน ระบบปัจจุบัน block การสร้าง Pixel หากชน address ไม่เปลี่ยน Channel ทีมเอง
6. ยังไม่ได้ build/run Docker image ทั้งชุดหลังแก้ Dockerfile แม้ build local ผ่าน
7. เต็มจอส่งออก PDF แบบ raster PNG ฝังใน A3 ไม่ใช่ vector; ถ้าต้องการงานพิมพ์ขนาดใหญ่มาก ควรเพิ่ม SVG/vector PDF ในรอบถัดไป

## ข้อจำกัด/สิ่งที่ต้องระวัง

- เว็บเดิมไม่มีฟิลด์เก็บตำแหน่ง X/Y ของ Controller: เก็บพิกัดในฐานข้อมูลแอปและไฟล์ Preview ประกอบ ไม่ควรแอบเพิ่ม field ที่ API ไม่รองรับ
- การจัด Channel อัตโนมัติแบบก่อนหน้าอนุญาต reuse เมื่อนอกระยะใกล้ แต่การส่ง Channel/Pixel แบบเว็บเดิมจะชน address หากเริ่ม Pixel ซ้ำ จึง block Pixel generation เมื่อพบคู่ซ้ำ; อย่าสุ่มเปลี่ยน Channel ของทีมเอง
- สำรอง/Restore ไม่เก็บบัญชีหรือสิทธิ์ผู้ใช้ไว้ในไฟล์; เก็บประวัติ Controller โดยเฉพาะและโซน
- `scripts/import-between-my-lips.cjs --verify` เดิมคาดว่า Channel/Pixel เป็น 0; หลังจัด Pixel จริงจะไม่ผ่านเงื่อนไขนี้ตามการออกแบบ ต้องปรับการตรวจหรือใช้ตรวจ labels/positions แยก
- source repository มีไฟล์เปลี่ยน/ไม่ได้ track จำนวนมากจากงานก่อนหน้า ห้าม reset/clean/discard
- `.env` มี credential จริง ห้ามพิมพ์ค่าใน log/Markdown/คำตอบ หรือรวมใน zip
- ข้อมูลเว็บเดิมตรวจอ่านล่าสุด: Seat 1/26/33/59/60/61/89/90; Seat 89 = PP Krit My Pleasure - Impact (งานเก่า); Seat 90 = PP KRIT BETWEEN MY LIPS (ใหม่ ว่าง ยังไม่รับผัง)
- หลักฐานเว็บเดิม: `deliverables/upstream-audit/system-audit.json`, `formatted/SeatTableLayout.c40f868f.js` ฟังก์ชัน Generate IDs/Save, และ read API observations; ตรวจสดแบบ GET แล้วพบตัวอย่าง `channel=2,pixelId=1/11/21` และ `channel=23,pixelId=1/21/41`

## รันและทดสอบ

Workspace Windows PowerShell: `D:\PP2026\BKP`

```powershell
# เครื่องนี้ใช้ container เดิม อย่าสร้างฐานใหม่ทับ
docker --context desktop-linux start seatcollab-pg
# สำหรับเครื่องใหม่ที่ยังไม่มีฐาน: docker compose up -d db
npm run build
cargo build --manifest-path backend/Cargo.toml
cargo test --manifest-path backend/Cargo.toml
node --test tests/security.test.js
node --test tests/controller-model.test.mjs tests/controller-optimizer.test.mjs
```

ก่อน build บน Windows ให้หยุดเฉพาะ process ที่ตรวจแล้วว่าชี้ไป `backend/target/debug/seat-collab-api.exe` เพราะ Windows ล็อก binary

```powershell
Start-Process -FilePath 'D:\PP2026\BKP\backend\target\debug\seat-collab-api.exe' -WorkingDirectory 'D:\PP2026\BKP' -WindowStyle Hidden -RedirectStandardOutput 'D:\PP2026\BKP\server.log' -RedirectStandardError 'D:\PP2026\BKP\server.err.log'
```

แอป `http://localhost:5173/?seat=between-my-lips-2026`; หน้าจัดการ `/account#backups`
PostgreSQL จาก `.env` (Docker `seatcollab-pg`, host port 5437 ตาม setup เดิม)
Integration tests สร้างและลบเฉพาะ DB ชื่อ `seat_collab_test_*`, upstream เป็น mock loopback

```powershell
backend/target/debug/seat-collab-api.exe --export-backup deliverables/seat-collab-backup-latest.json
node scripts/verify-backup.cjs deliverables/seat-collab-backup-latest.json
```

Browser QA ใช้ `mcp__cua_repl` เท่านั้น; browser `iab` ID 2 / app tab 3 / upstream tab 1 (ต้อง inventory ใหม่ถ้าหาย); ปิด activity ด้วย `::browser-complete{title="..."}` ก่อนสลับใช้ shell หรือ final
