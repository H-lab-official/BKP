const $ = id => document.getElementById(id);
let setupRequired = false;
async function initialize() {
    try {
        const result = await fetch('/api/auth/status', { cache: 'no-store' });
        if (!result.ok) throw new Error('ตรวจสอบระบบไม่ได้ กรุณาลองใหม่');
        ({ setupRequired } = await result.json());
        if (setupRequired) {
            $('title').textContent = 'สร้างผู้ดูแลระบบคนแรก';
            $('description').textContent = 'กำหนดบัญชีของคุณเพื่อเริ่มใช้งาน จากนั้นสร้างบัญชีให้ทีมในหน้าจัดการผู้ใช้';
            $('displayField').hidden = false;
            $('confirmField').hidden = false;
            $('confirmPassword').required = true;
            $('password').minLength = 10;
            $('password').autocomplete = 'new-password';
        }
        $('submit').textContent = setupRequired ? 'สร้างบัญชีและเริ่มใช้งาน' : 'เข้าสู่ระบบ';
        $('submit').disabled = false;
        $('username').focus();
    } catch (error) { $('message').textContent = error.message; }
}
$('loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    $('message').textContent = '';
    if (setupRequired && $('password').value !== $('confirmPassword').value) {
        $('message').textContent = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน'; return;
    }
    $('submit').disabled = true;
    try {
        const response = await fetch(`/api/auth/${setupRequired ? 'setup' : 'login'}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: $('username').value, password: $('password').value,
                display_name: $('displayName').value })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'เข้าสู่ระบบไม่สำเร็จ');
        location.replace('/');
    } catch (error) {
        $('message').textContent = error.message;
        $('submit').disabled = false;
    }
});
initialize();
