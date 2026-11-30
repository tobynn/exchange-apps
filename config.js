// Supabase 대시보드 > Project Settings > API Keys 에서 복사해 붙여 넣으세요.
// 둘 다 브라우저에 공개돼도 괜찮은 값이에요. secret 키(sb_secret_...)나 service_role 키는 절대 넣지 마세요.
window.APP_CONFIG = {
  supabaseUrl: "",   // 예: "https://abcdefghijkl.supabase.co"
  supabaseKey: "",   // publishable 키 "sb_publishable_..." (예전 프로젝트는 "anon public" 키)
  otpLength: 6       // Authentication > Email 의 "Email OTP Length" 와 같은 숫자 (6 또는 8)
};
