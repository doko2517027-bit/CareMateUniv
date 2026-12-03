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
