import { advanceGuidedRegistration, goBackGuidedRegistration, guidedOptions, guidedReviewText, startGuidedRegistration, type GuidedSession } from "./guided-property-registration.ts";
import { claimGuidedReview, createGuidedSession, deleteGuidedSession, listWritableRegistrationOffices, loadGuidedSession, saveGuidedSession, type StoredGuidedSession } from "./guided-registration-store.ts";
import { createProperty } from "./property-service.ts";
import { copyTelegramPhotoToArchive } from "./telegram-media-archive.ts";
import { claimTelegramMediaIngest, releaseTelegramMediaIngest, completeTelegramMediaIngest } from "./property-media-service.ts";

interface GuidedEnv { DB: D1Database; TELEGRAM_BOT_TOKEN: string; TELEGRAM_ARCHIVE_CHAT_ID?: string; }
interface TelegramMessage { message_id?: number; text?: string; photo?: Array<{file_id:string;width:number;height:number}>; from?:{id?:number}; chat?:{id?:number;type?:string}; }
interface TelegramCallback { id:string; data?:string; from:{id?:number}; message?:{chat:{id?:number;type?:string};message_id:number}; }
interface GuidedUpdate { message?: TelegramMessage; callback_query?: TelegramCallback; }
type Keyboard = { inline_keyboard: Array<Array<{text:string;callback_data:string}>> };
type Result = { handled:boolean; chatId?:number; text?:string; keyboard?:Keyboard; callbackId?:string; editMessageId?:number; };
export function decorateGuidedMessage(message:string):string {
 if(["🧾","🏙️","📸","🪄","🏡","🚫","↩️","💰","🛌","📐","📍","🖋️","🤝","🏠","✨","⏳"].some(emoji=>message.startsWith(emoji)))return message;
 const rules:Array<[RegExp,string]>=[[/دفتر|عضو فعال/u,"🏙️"],[/عکس|تصویر|آرشیو/u,"📸"],[/ویرایش/u,"🪄"],[/خلاصه|اطلاعات/u,"🧾"],[/تأیید|پیش‌نویس|ثبت ملک/u,"🏡"],[/لغو/u,"🚫"],[/بازگشت/u,"↩️"],[/قیمت|رهن|اجاره/u,"💰"],[/اتاق خواب/u,"🛌"],[/متراژ/u,"📐"],[/محله/u,"📍"],[/توضیحات/u,"🖋️"],[/نوع معامله/u,"🤝"],[/نوع ملک/u,"🏠"]];
 const match=rules.find(([pattern])=>pattern.test(message));
 return `${match?.[1]??"✨"} ${message}`;
}
function keyboard(rows:Array<Array<{text:string;callback_data:string}>>):Keyboard{return {inline_keyboard:rows};}
function optionKeyboard(step:GuidedSession["step"],token:string):Keyboard {
  return keyboard(guidedOptions(step).map(x=>[{text:x.label,callback_data:"g:"+token+":"+x.value}]));
}
function reviewKeyboard(token:string):Keyboard{return keyboard([[{text:"🟢 تأیید و ساخت پیش‌نویس",callback_data:"g:"+token+":yes"}],[{text:"🪄 ویرایش اطلاعات",callback_data:"g:"+token+":edit"}],[{text:"↩️ بازگشت به توضیحات",callback_data:"g:"+token+":back"}],[{text:"🚫 لغو ثبت",callback_data:"g:"+token+":cancel"}]]);}
function editKeyboard(token:string,dealType:GuidedSession["draft"]["dealType"]):Keyboard {
 const fields:Array<[string,string]>=[["🤝 نوع معامله","deal_type"],["🏠 نوع ملک","property_type"],["📍 محله","neighborhood"],["📐 متراژ","area_sqm"],["🛌 اتاق خواب","bedrooms"],[dealType==="rent"?"💰 ودیعه / رهن":"💰 قیمت / رهن","price"]];
 if(dealType==="rent")fields.push(["💵 اجاره ماهانه","rent_monthly"]);
 fields.push(["🖋️ توضیحات","description"]);
 return keyboard(fields.map(([label,field])=>[{text:label,callback_data:"g:"+token+":edit:"+field}]).concat([[{text:"🧾 بازگشت به خلاصه",callback_data:"g:"+token+":edit:review"}]]));
}
function promptFor(session:GuidedSession):string {
  const prompts:Record<GuidedSession["step"],string>={
    deal_type:"🤝 نوع معامله را انتخاب کنید:",property_type:"🏠 نوع ملک را انتخاب کنید:",neighborhood:"📍 نام محله را وارد کنید:",
    area_sqm:"📐 متراژ ملک چند مترمربع است؟",bedrooms:"🛌 تعداد اتاق خواب را وارد کنید یا «رد کردن» را بفرستید.",
    price:session.draft.dealType==="rent"?"💰 مبلغ ودیعه یا رهن را به ریال وارد کنید یا «رد کردن» را بفرستید.":session.draft.dealType==="mortgage"?"💰 مبلغ رهن را به ریال وارد کنید یا «رد کردن» را بفرستید.":"💰 قیمت کل را به ریال وارد کنید یا «رد کردن» را بفرستید.",rent_monthly:"💵 اجاره ماهانه را به ریال وارد کنید یا «رد کردن» را بفرستید.",
    description:"🖋️ توضیحات ملک را بنویسید یا «رد کردن» را بفرستید.",review:guidedReviewText(session),creating:"⏳ پیش‌نویس در حال ساخته‌شدن است؛ لطفاً کمی صبر کنید.",photos:"📸 پیش‌نویس ساخته شد. عکس‌های ملک را یکی‌یکی ارسال کنید. برای پایان، «اتمام عکس‌ها» را بفرستید.",
  };return prompts[session.step];
}
function nextKeyboard(session:StoredGuidedSession):Keyboard|undefined {
  if(session.step==="deal_type"||session.step==="property_type")return optionKeyboard(session.step,session.callbackToken);
  if(session.step==="review")return reviewKeyboard(session.callbackToken);
  if(session.step==="photos")return keyboard([[{text:"🏁 اتمام عکس‌ها",callback_data:"g:"+session.callbackToken+":done"}],[{text:"🚫 لغو",callback_data:"g:"+session.callbackToken+":cancel"}]]);
  if(session.step==="bedrooms"||session.step==="price"||session.step==="rent_monthly"||session.step==="description")return keyboard([[{text:"⏭️ رد کردن",callback_data:"g:"+session.callbackToken+":skip"}],[{text:"↩️ بازگشت",callback_data:"g:"+session.callbackToken+":back"},{text:"🚫 لغو",callback_data:"g:"+session.callbackToken+":cancel"}]]);
  return keyboard([[{text:"↩️ بازگشت",callback_data:"g:"+session.callbackToken+":back"},{text:"🚫 لغو ثبت",callback_data:"g:"+session.callbackToken+":cancel"}]]);
}
function propertyCode(session:StoredGuidedSession):string{return "MLK-"+session.callbackToken.toUpperCase();}
function propertyInput(session:StoredGuidedSession){
 const d=session.draft;
 return {propertyCode:propertyCode(session),dealType:d.dealType!,propertyType:d.propertyType!,areaSqm:d.areaSqm??null,bedrooms:d.bedrooms??null,
   priceTotalIrr:d.priceIrr??null,mortgageIrr:d.mortgageIrr??null,rentMonthlyIrr:d.rentMonthlyIrr??null,neighborhood:d.neighborhood??null,description:d.description??null};
}
async function recoverCreatedProperty(env:GuidedEnv,userId:number,session:StoredGuidedSession):Promise<"recovered"|"not-found"|"failed"> {
 const row=await env.DB.prepare("SELECT id FROM properties WHERE office_id = ?1 AND property_code = ?2 LIMIT 1")
  .bind(session.officeId,propertyCode(session)).first<{id:string}>();
 if(row){
  session.propertyId=row.id;session.step="photos";
  return await saveGuidedSession(env.DB,userId,session)?"recovered":"failed";
 }
 session.step="review";
 return await saveGuidedSession(env.DB,userId,session)?"not-found":"failed";
}

async function recoverCreatingProperty(env:GuidedEnv,userId:number,session:StoredGuidedSession):Promise<"recovered"|"pending"|"reset"|"failed"> {
 const row=await env.DB.prepare("SELECT id FROM properties WHERE office_id = ?1 AND property_code = ?2 LIMIT 1")
  .bind(session.officeId,propertyCode(session)).first<{id:string}>();
 if(row){
  session.propertyId=row.id;session.step="photos";
  return await saveGuidedSession(env.DB,userId,session)?"recovered":"failed";
 }
 const ageMs=Date.now()-Date.parse(session.updatedAt);
 if(!Number.isFinite(ageMs)||ageMs<120_000)return "pending";
 session.step="review";
 return await saveGuidedSession(env.DB,userId,session)?"reset":"failed";
}
export async function handleGuidedTelegramUpdate(update:GuidedUpdate,env:GuidedEnv):Promise<Result>{
 const msg=update.message, cb=update.callback_query;
 if(cb){
  const chatId=cb.message?.chat.id;if(typeof cb.from.id!=="number"||typeof chatId!=="number"||typeof cb.data!=="string")return {handled:true,callbackId:cb.id};
  if(cb.message?.chat.type!=="private")return {handled:true,callbackId:cb.id};
  const editMessageId=cb.message?.message_id;
  if(cb.data.startsWith("o:")){
   const officeId=cb.data.slice(2);const offices=await listWritableRegistrationOffices(env.DB,cb.from.id);
   const office=offices.find(x=>x.id===officeId);
   if(!office)return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"این دفتر در دسترس نیست یا مجوز ثبت ندارید."};
   const session=startGuidedRegistration(officeId);
   const stored=await createGuidedSession(env.DB,cb.from.id,officeId,session);
   if(!stored)return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"جلسهٔ ثبت قبلی وجود دارد یا دسترسی تغییر کرده است. ابتدا آن را ادامه دهید یا لغو کنید."};
   return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"ثبت ملک در دفتر «"+office.name+"» شروع شد.\n"+promptFor(stored),keyboard:nextKeyboard(stored)};
  }
  if(!cb.data.startsWith("g:"))return {handled:false};
  const parts=cb.data.split(":");const token=parts[1]??"",action=parts[2]??"";
  const session=await loadGuidedSession(env.DB,cb.from.id,token);
  if(!session)return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"این دکمه منقضی شده یا دیگر دسترسی ندارید. برای شروع دوباره «ثبت ملک جدید» را بزنید."};
  if(session.step==="creating"){
   const recovery=await recoverCreatingProperty(env,cb.from.id,session);
   if(recovery==="failed")return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"بازیابی وضعیت ساخت پیش‌نویس ناموفق بود؛ لطفاً کمی بعد دوباره /start را بزنید."};
   if(recovery==="pending")return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"ساخت پیش‌نویس هنوز در حال انجام است؛ کمی بعد دوباره بررسی کنید."};
   return {handled:true,chatId,callbackId:cb.id,editMessageId,text:recovery==="recovered"?"پیش‌نویس ساخته شد. عکس‌های ملک را ارسال کنید.":"ساخت قبلی کامل نشد؛ اطلاعات برای تأیید دوباره آماده است.",keyboard:recovery==="recovered"?nextKeyboard(session):reviewKeyboard(session.callbackToken)};
  }
  if(action==="edit"&&session.step==="review"){
   const field=parts[3]??"";
   if(!field)return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"کدام بخش را می‌خواهید ویرایش کنید؟",keyboard:editKeyboard(session.callbackToken,session.draft.dealType)};
   const allowed=["deal_type","property_type","neighborhood","area_sqm","bedrooms","price","rent_monthly","description","review"];
   if(!allowed.includes(field)||(field==="rent_monthly"&&session.draft.dealType!=="rent"))return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"این فیلد برای ویرایش معتبر نیست.",keyboard:reviewKeyboard(session.callbackToken)};
   if(field==="review")return {handled:true,chatId,callbackId:cb.id,editMessageId,text:guidedReviewText(session),keyboard:reviewKeyboard(session.callbackToken)};
   session.draft.__editSnapshot=JSON.stringify(session.draft);
   session.step=field as StoredGuidedSession["step"];
   const saved=await saveGuidedSession(env.DB,cb.from.id,session);
   return {handled:true,chatId,callbackId:cb.id,editMessageId,text:saved?"ویرایش را انجام دهید.\n"+promptFor(session):"ذخیرهٔ مرحلهٔ ویرایش ناموفق بود؛ دوباره تلاش کنید.",keyboard:nextKeyboard(session)};
  }
  if(action==="cancel"){await deleteGuidedSession(env.DB,cb.from.id,token);return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"ثبت ملک لغو شد."};}
  if(session.step==="photos"&&!session.propertyId){
   const recovery=await recoverCreatedProperty(env,cb.from.id,session);
   if(recovery==="failed")return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"بازیابی پیش‌نویس ناموفق بود؛ لطفاً دوباره تلاش کنید."};
   if(recovery==="recovered")return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"پیش‌نویس قبلی بازیابی شد. عکس‌های ملک را ارسال کنید.",keyboard:nextKeyboard(session)};
  }
  if(action==="back"){
   const previous=goBackGuidedRegistration(session);
   if(!previous)return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"در این مرحله امکان بازگشت وجود ندارد."};
   Object.assign(session,previous);
   const saved=await saveGuidedSession(env.DB,cb.from.id,session);
   return {handled:true,chatId,callbackId:cb.id,editMessageId,text:saved?promptFor(session):"ذخیرهٔ بازگشت ناموفق بود؛ دوباره تلاش کنید.",keyboard:nextKeyboard(session)};
  }
  if(action==="yes"&&session.step==="review"){
   if(!await claimGuidedReview(env.DB,cb.from.id,session))return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"این تأیید قبلاً پردازش شده یا جلسه تغییر کرده است."};
   const created=await createProperty(env.DB,session.officeId,cb.from.id,propertyInput(session));
   if(!created.ok){session.step="review";const restored=await saveGuidedSession(env.DB,cb.from.id,session);return {handled:true,chatId,callbackId:cb.id,editMessageId,text:restored?created.message:"ساخت پیش‌نویس ناموفق بود و بازیابی مرحله هم ذخیره نشد؛ لطفاً از ادامهٔ ثبت خودداری کنید و به مدیر اطلاع دهید."};}
   session.propertyId=created.id;session.step="photos";
   if(!await saveGuidedSession(env.DB,cb.from.id,session))return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"پیش‌نویس ساخته شد، اما ذخیرهٔ مرحلهٔ عکس ناموفق بود. اطلاعات ثبت شده و بازیابی آن در تلاش بعدی انجام می‌شود؛ لطفاً /start را بزنید."};
   return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"پیش‌نویس ملک ساخته شد.\n"+promptFor(session),keyboard:nextKeyboard(session)};
  }
  if(action==="done"&&session.step==="photos"){await deleteGuidedSession(env.DB,cb.from.id,token);return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"ثبت ملک و عکس‌ها به پایان رسید."};}
  if(action==="skip"&&(session.step==="bedrooms"||session.step==="price"||session.step==="rent_monthly"||session.step==="description")){
   const editSnapshot=session.draft.__editSnapshot;
   const editedStep=session.step;
   const advanced=advanceGuidedRegistration(session,"رد کردن");if(!advanced.ok)return {handled:true,chatId,callbackId:cb.id,editMessageId,text:advanced.message};
   Object.assign(session,advanced.session);
   if(editSnapshot){
    let original:StoredGuidedSession["draft"]|null=null;
    try{original=JSON.parse(editSnapshot) as StoredGuidedSession["draft"];}catch{}
    if(original){
     const field=editedStep==="bedrooms"?"bedrooms":editedStep==="price"?(session.draft.dealType==="rent"||session.draft.dealType==="mortgage"?"mortgageIrr":"priceIrr"):editedStep==="rent_monthly"?"rentMonthlyIrr":"description";
     const value=session.draft[field];
     session.draft={...original,[field]:value};
     if(value===undefined)delete session.draft[field];
     delete session.draft.__editSnapshot;
     session.step="review";
    }
   }
   const saved=await saveGuidedSession(env.DB,cb.from.id,session);
   if(!saved)return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"ذخیرهٔ این مرحله ناموفق بود. لطفاً دوباره /start را بزنید تا وضعیت ذخیره‌شده بازیابی شود."};
   return {handled:true,chatId,callbackId:cb.id,editMessageId,text:promptFor(session),keyboard:nextKeyboard(session)};
  }
  if(session.step==="deal_type"||session.step==="property_type"){
   const advanced=advanceGuidedRegistration(session,action);if(!advanced.ok)return {handled:true,chatId,callbackId:cb.id,editMessageId,text:advanced.message};
   const editSnapshot=session.draft.__editSnapshot;
   const editedStep=session.step;
   Object.assign(session,advanced.session);
   if(editSnapshot){
    let original:StoredGuidedSession["draft"]|null=null;
    try{original=JSON.parse(editSnapshot) as StoredGuidedSession["draft"];}catch{}
    if(original){
     if(editedStep==="deal_type"){
      const dealType=session.draft.dealType;
      session.draft={...original,dealType};
      delete session.draft.priceIrr;delete session.draft.mortgageIrr;delete session.draft.rentMonthlyIrr;
     }else if(editedStep==="property_type"){
      session.draft={...original,propertyType:session.draft.propertyType};
     }
     else {
      const field=editedStep==="neighborhood"?"neighborhood":editedStep==="area_sqm"?"areaSqm":editedStep==="bedrooms"?"bedrooms":editedStep==="price"?(session.draft.dealType==="rent"||session.draft.dealType==="mortgage"?"mortgageIrr":"priceIrr"):editedStep==="rent_monthly"?"rentMonthlyIrr":"description";
      const value=session.draft[field];
      session.draft={...original,[field]:value};
      if(value===undefined)delete session.draft[field];
     }
     delete session.draft.__editSnapshot;
     session.step="review";
    }
   }
   const saved=await saveGuidedSession(env.DB,cb.from.id,session);
   if(!saved)return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"ذخیرهٔ این انتخاب ناموفق بود؛ لطفاً دوباره /start را بزنید تا وضعیت ذخیره‌شده بازیابی شود."};
   return {handled:true,chatId,callbackId:cb.id,editMessageId,text:promptFor(session),keyboard:nextKeyboard(session)};
  }
  return {handled:true,chatId,callbackId:cb.id,editMessageId,text:"این گزینه در مرحلهٔ فعلی معتبر نیست."};
 }
 if(!msg||typeof msg.from?.id!=="number"||typeof msg.chat?.id!=="number")return {handled:false};
 const chatId=msg.chat.id,userId=msg.from.id;
 const text=msg.text?.trim();
 if(msg.chat.type!=="private"){
  if(text==="/start"||text==="ثبت ملک جدید")return {handled:true};
  return {handled:false};
 }
 if(text==="/start"||text==="ثبت ملک جدید"){
  const existing=await loadGuidedSession(env.DB,userId);
  if(existing){
   if(existing.step==="creating"){
    const recovery=await recoverCreatingProperty(env,userId,existing);
    if(recovery==="failed")return {handled:true,chatId,text:"بازیابی وضعیت ساخت پیش‌نویس ناموفق بود؛ لطفاً کمی بعد دوباره تلاش کنید."};
    if(recovery==="pending")return {handled:true,chatId,text:"ساخت پیش‌نویس هنوز در حال انجام است؛ کمی بعد دوباره /start را بزنید."};
    if(recovery==="reset")return {handled:true,chatId,text:"ساخت قبلی کامل نشد؛ اطلاعات برای تأیید دوباره آماده است.\n"+promptFor(existing),keyboard:reviewKeyboard(existing.callbackToken)};
   }
   if(existing.step==="photos"&&!existing.propertyId){
    const recovery=await recoverCreatedProperty(env,userId,existing);
    if(recovery==="failed")return {handled:true,chatId,text:"بازیابی پیش‌نویس ناموفق بود؛ لطفاً دوباره تلاش کنید."};
   }
   return {handled:true,chatId,text:"جلسهٔ ثبت قبلی شما ادامه پیدا می‌کند.\n"+promptFor(existing),keyboard:nextKeyboard(existing)};
  }
  const offices=await listWritableRegistrationOffices(env.DB,userId);
  if(!offices.length)return {handled:true,chatId,text:"برای ثبت ملک، ابتدا باید عضو فعال یک دفتر با دسترسی ثبت باشید."};
  return {handled:true,chatId,text:"دفتر موردنظر را انتخاب کنید:",keyboard:keyboard(offices.map(o=>[{text:"🏢 "+o.name,callback_data:"o:"+o.id}]))};
 }
 const session=await loadGuidedSession(env.DB,userId);
 if(!session)return {handled:false};
 if(session.step==="creating"){
  const recovery=await recoverCreatingProperty(env,userId,session);
  if(recovery==="failed")return {handled:true,chatId,text:"بازیابی وضعیت ساخت پیش‌نویس ناموفق بود؛ لطفاً کمی بعد دوباره تلاش کنید."};
  if(recovery==="pending")return {handled:true,chatId,text:"ساخت پیش‌نویس هنوز در حال انجام است؛ کمی بعد دوباره /start را بزنید."};
  if(recovery==="reset")return {handled:true,chatId,text:"ساخت قبلی کامل نشد؛ اطلاعات برای تأیید دوباره آماده است.\n"+promptFor(session),keyboard:reviewKeyboard(session.callbackToken)};
  return {handled:true,chatId,text:"پیش‌نویس ساخته شد.\n"+promptFor(session),keyboard:nextKeyboard(session)};
 }
 if(session.step==="photos"&&!session.propertyId){
  const recovery=await recoverCreatedProperty(env,userId,session);
  if(recovery==="failed")return {handled:true,chatId,text:"بازیابی پیش‌نویس ناموفق بود؛ عکس فعلاً ذخیره نمی‌شود."};
  if(recovery==="not-found")return {handled:true,chatId,text:"ساخت پیش‌نویس کامل نشده است. لطفاً تأیید ساخت پیش‌نویس را دوباره بزنید.",keyboard:reviewKeyboard(session.callbackToken)};
 }
 if(session.step==="photos"&&Array.isArray(msg.photo)&&msg.photo.length&&session.propertyId){
  if(!env.TELEGRAM_ARCHIVE_CHAT_ID)return {handled:true,chatId,text:"آرشیو خصوصی تنظیم نشده است؛ عکس ذخیره نشد."};
  if(typeof msg.message_id!=="number")return {handled:true,chatId,text:"شناسه پیام عکس معتبر نیست؛ لطفاً عکس را دوباره ارسال کنید."};
  const claim=await claimTelegramMediaIngest(env.DB,session.officeId,session.propertyId,chatId,msg.message_id);
  if(claim.status==="completed")return {handled:true,chatId,text:"این عکس قبلاً ثبت شده است؛ عکس بعدی را ارسال کنید."};
  if(claim.status==="busy")return {handled:true,chatId,text:"این عکس در حال پردازش است؛ کمی بعد دوباره بررسی کنید."};
  const archived=await copyTelegramPhotoToArchive(env.TELEGRAM_BOT_TOKEN,env.TELEGRAM_ARCHIVE_CHAT_ID,msg.photo);
  if(!archived.ok){
   await releaseTelegramMediaIngest(env.DB,session.officeId,session.propertyId,chatId,msg.message_id,claim.leaseToken);
   return {handled:true,chatId,text:archived.message};
  }
  const saved=await completeTelegramMediaIngest(env.DB,session.officeId,session.propertyId,userId,chatId,msg.message_id,claim.leaseToken,{
   telegramFileId:archived.archived.fileId,mediaKind:"photo",archiveMessageId:archived.archived.archiveMessageId
  });
  return {handled:true,chatId,text:saved.ok?"عکس ذخیره و به همین پرونده متصل شد. عکس بعدی را ارسال کنید.":"عکس به آرشیو منتقل شد، اما ثبت نهایی ناموفق بود. لطفاً عکس را دوباره ارسال نکنید تا مدیر وضعیت را بررسی کند."};
 }
 if(session.step==="photos"&&text==="اتمام عکس‌ها"){await deleteGuidedSession(env.DB,userId,session.callbackToken);return {handled:true,chatId,text:"ثبت ملک و عکس‌ها به پایان رسید."};}
 if(!text)return {handled:true,chatId,text:"در این مرحله متن یا گزینهٔ مشخص‌شده را ارسال کنید."};
 if(text==="بازگشت"){
  const previous=goBackGuidedRegistration(session);
  if(!previous)return {handled:true,chatId,text:"در این مرحله امکان بازگشت وجود ندارد."};
  Object.assign(session,previous);
  const saved=await saveGuidedSession(env.DB,userId,session);
  return {handled:true,chatId,text:saved?promptFor(session):"ذخیرهٔ بازگشت ناموفق بود؛ دوباره تلاش کنید.",keyboard:nextKeyboard(session)};
 }
 if(text==="/cancel"||text==="لغو"){await deleteGuidedSession(env.DB,userId,session.callbackToken);return {handled:true,chatId,text:"ثبت ملک لغو شد."};}
 const advanced=advanceGuidedRegistration(session,text);
 if(!advanced.ok)return {handled:true,chatId,text:advanced.message,keyboard:nextKeyboard(session)};
 const editSnapshot=session.draft.__editSnapshot;
 const editedStep=session.step;
 Object.assign(session,advanced.session);
 if(editSnapshot){
  let original:StoredGuidedSession["draft"]|null=null;
  try{original=JSON.parse(editSnapshot) as StoredGuidedSession["draft"];}catch{}
  if(original){
   if(editedStep==="deal_type"){
      const dealType=session.draft.dealType;
      session.draft={...original,dealType};
      delete session.draft.priceIrr;delete session.draft.mortgageIrr;delete session.draft.rentMonthlyIrr;
     }else if(editedStep==="property_type"){
      session.draft={...original,propertyType:session.draft.propertyType};
     }
   else {
    const field=editedStep==="neighborhood"?"neighborhood":editedStep==="area_sqm"?"areaSqm":editedStep==="bedrooms"?"bedrooms":editedStep==="price"?(session.draft.dealType==="rent"||session.draft.dealType==="mortgage"?"mortgageIrr":"priceIrr"):editedStep==="rent_monthly"?"rentMonthlyIrr":"description";
    const value=session.draft[field];
    session.draft={...original,[field]:value};
    if(value===undefined)delete session.draft[field];
   }
   delete session.draft.__editSnapshot;
   session.step="review";
  }
 }
 const saved=await saveGuidedSession(env.DB,userId,session);
 if(!saved)return {handled:true,chatId,text:"ذخیرهٔ این مرحله ناموفق بود. لطفاً دوباره /start را بزنید تا وضعیت ذخیره‌شده بازیابی شود."};
 if(session.step==="review")return {handled:true,chatId,text:promptFor(session),keyboard:nextKeyboard(session)};
 return {handled:true,chatId,text:promptFor(session),keyboard:nextKeyboard(session)};
}
