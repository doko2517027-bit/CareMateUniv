import { auth } from './firebase.js?v=8';
export async function pushApi(method, data = {}) {
  if (!auth.currentUser) throw new Error('ログインしてください。');
  const token = await auth.currentUser.getIdToken();
  const response = await fetch(`https://caremate-auth.onrender.com/api/${method}`, { method:'POST', headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({data}),signal:AbortSignal.timeout(25000) });
  const result = await response.json();
  if (!response.ok || result.error) throw new Error(result.error?.message || '通知の登録・送信に失敗しました。');
  return result.data;
}
export async function registerPush() {
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window) || Notification.permission !== 'granted') return false;
  const registration = await navigator.serviceWorker.register('./sw.js');
  await navigator.serviceWorker.ready;
  const { publicKey } = await pushApi('getStudyPushConfig');
  const bytes = Uint8Array.from(atob(publicKey.replaceAll('-','+').replaceAll('_','/')), c=>c.charCodeAt(0));
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && subscription.options.applicationServerKey && !Array.from(new Uint8Array(subscription.options.applicationServerKey)).every((byte,i)=>byte===bytes[i])) { await subscription.unsubscribe(); subscription=null; }
  subscription ||= await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
  await pushApi('registerStudyPush',{subscription:subscription.toJSON()});
  return true;
}

export function pushEnvironmentMessage() {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  if (ios && !installed) return 'iPhone・iPadでは、共有メニューから「ホーム画面に追加」し、追加したCMUを開いて通知を許可してください。';
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return 'この画面ではプッシュ通知を登録できません。対応ブラウザか、ホーム画面のCMUから開いてください。';
  if (Notification.permission === 'denied') return '端末の設定でCMUの通知を許可してから、もう一度登録してください。';
  return '';
}
export async function enablePushFromTap() {
  const reason = pushEnvironmentMessage();
  if (reason) throw new Error(reason);
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('通知は許可されていません。端末の通知設定をご確認ください。');
  if (!await registerPush()) throw new Error('この端末の通知を登録できませんでした。');
  return permission;
}
