'use client';
import { FormEvent, useEffect, useRef, useState } from 'react';

type Student = {id:string;name:string;grade:string;guardian:string|null;active:number;arrival:string|null;status:string};
type StudentReference = {id:string;name:string;grade:string;active?:number};
type Role = 'admin'|'manager'|'teacher'|'student'|'parent';
type Account = {username:string;role:Role;scope:string;subjects:string;enabled:number;protected?:boolean;linked_students?:StudentReference[]};
const roleNames:Record<Role,string>={admin:'Administrator',manager:'Manager',teacher:'Teacher',student:'Student',parent:'Parent'};
type Lesson = {id:number;title:string;grade:string;opened:string;closed:string|null;editable:boolean;grace_minutes:number;
  students:{id:string;name:string;arrived:string|null;status:'Present'|'Late'|'Absent'|'Pending'}[]};
type LessonList = {scope:string;subjects:string[];lessons:Lesson[]};
type InviteDraft={id:string;name:string;role:'teacher'|'student';scope:string;subjects:string;email:string|null;status:string};
type LessonTotal={id:string;name:string;grade:string;lessons:number;present:number;late:number;absent:number};
type CalendarDay={day:string;lessons:number;present:number;late:number;absent:number;pending:number};
type CameraDevice={id:number;name:string;grade:string;last_seen:string|null;synced_version:string|null;synced_at:string|null;sync_status:'not_synced'|'pending'|'synced'};
const utcDay=(value:string)=>new Date(value+'T12:00:00Z');
const dayKey=(value:Date)=>value.toISOString().slice(0,10);
type Dashboard = {role:Role;username:string;day:string;today:string;lesson_grace_minutes:number;school_timezone:string;linked_students?:StudentReference[];rows:Student[];history:{day:string;status:string;count:number}[];activity:{day:string;name:string;arrival:string;status:string}[]};

function parseInstant(value:string):Date {
  // The API sends offset-aware UTC. Older server timestamps without an offset were UTC.
  return new Date(/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)?value:value+'Z');
}
function localTime(value:string|null|undefined,seconds=false):string {
  if(!value)return '—';
  if(/^\d{2}:\d{2}(:\d{2})?$/.test(value))return value;
  const instant=parseInstant(value);
  if(Number.isNaN(instant.getTime()))return value;
  return new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit',...(seconds?{second:'2-digit'} as const:{}),hourCycle:'h23'}).format(instant);
}
function localDateTime(value:string|null|undefined):string {
  if(!value)return '—';
  const instant=parseInstant(value);
  return Number.isNaN(instant.getTime())?value:new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(instant);
}
function schoolDateFor(value:string,timeZone:string):string {
  const parts=new Intl.DateTimeFormat('en',{year:'numeric',month:'2-digit',day:'2-digit',timeZone}).formatToParts(parseInstant(value));
  const get=(type:string)=>parts.find(part=>part.type===type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

async function api<T>(path:string, options?: RequestInit):Promise<T> {
  const response=await fetch('/api/'+path,options);
  const data=await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(typeof data.detail==='string' ? data.detail : 'Request failed ('+response.status+').');
  return data;
}
function json(method:string, data:unknown):RequestInit {
  return {method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)};
}

function AccountEditor({user,students,busy,save}:{user:Account;students:Student[];busy:boolean;save:(value:{role:Role;scope:string;subjects:string;enabled:boolean})=>void}) {
  const [role,setRole]=useState(user.role);
  const [scope,setScope]=useState(user.scope);
  const [subjects,setSubjects]=useState(user.subjects.replaceAll("|",", "));
  const [enabled,setEnabled]=useState(Boolean(user.enabled));
  const needsScope=role==='teacher'||role==='student';
  const changed=role!==user.role||scope!==user.scope||enabled!==Boolean(user.enabled)||subjects!==user.subjects.replaceAll("|",", ");
  return <form className="account-editor" onSubmit={event=>{
    event.preventDefault();
    if(role==='admin'&&user.role!=='admin'&&!window.confirm('Grant this account full administrator access?'))return;
    if(role==='parent'&&scope&&user.linked_students?.some(student=>student.id!==scope)&&!window.confirm('Change the parent’s linked student? Access to the previous student will be removed.'))return;
    save({role,scope,subjects,enabled});
  }}>
    <label>Role<select value={role} onChange={event=>{setRole(event.target.value as Role);setScope('');setSubjects('');}}>
      {(Object.keys(roleNames) as Role[]).map(option=><option key={option} value={option}>{roleNames[option]}</option>)}
    </select></label>
    {needsScope&&<label>{role==='teacher'?'Exact class or grade':'Student ID'}<input value={scope} onChange={event=>setScope(event.target.value)} required={enabled||role!==user.role} maxLength={100}/></label>}
    {role==='parent'&&<label>Linked student<select value={scope} onChange={event=>setScope(event.target.value)} required={enabled||role!==user.role}><option value="" disabled>Select a student</option>
      {students.map(student=><option key={student.id} value={student.id} disabled={Boolean(student.guardian&&student.guardian!==user.username)}>{student.name} · {student.grade} · {student.id}{student.guardian&&student.guardian!==user.username?' (already linked)':''}</option>)}
    </select></label>}
    {role==='teacher'&&<label>Subjects (comma separated)<input value={subjects} onChange={event=>setSubjects(event.target.value)} maxLength={400} required={enabled}/></label>}
    <label className="toggle-label"><input type="checkbox" checked={enabled} onChange={event=>setEnabled(event.target.checked)}/> Account active</label>
    <button disabled={busy||!changed}>Save changes</button>
  </form>;
}


export default function Home() {
  const [data,setData]=useState<Dashboard|null>(null);
  const [windowDays,setWindowDays]=useState(7);
  const [drafts,setDrafts]=useState<InviteDraft[]>([]);
  const [totals,setTotals]=useState<LessonTotal[]>([]);
  const [reports,setReports]=useState<{id:string;name:string;grade:string;subjects:{title:string;present:number;absences:string[]}[]}[]>([]);
  const [draftSearch,setDraftSearch]=useState('');
  const [calendar,setCalendar]=useState<CalendarDay[]>([]);
  const [overviewLesson,setOverviewLesson]=useState<number|null>(null);
  const [planned,setPlanned]=useState<{grade:string;periods:string;title:string;teacher:string;start:string;end:string}[]>([]);
  const [studentOptions,setStudentOptions]=useState<Student[]>([]);
  const [timetable,setTimetable]=useState<Record<string,string[][]>>({});
  const [tableGrade,setTableGrade]=useState('');
  const [lessonList,setLessonList]=useState<LessonList|null>(null);
  const [lessonFilter,setLessonFilter]=useState('');
  const [lessonSearch,setLessonSearch]=useState('');
  const [lessonId,setLessonId]=useState<number|null>(null);
  const [statusFilter,setStatusFilter]=useState('');
  const [resetToken,setResetToken]=useState('');
  const [forgot,setForgot]=useState(false);
  const [inviteToken,setInviteToken]=useState('');
  const [inviteInfo,setInviteInfo]=useState<{email:string;role:Role;student_name?:string}|null>(null);
  const [inviteError,setInviteError]=useState('');
  const [devices,setDevices]=useState<CameraDevice[]>([]);
  const [liveRefreshError,setLiveRefreshError]=useState(false);
  const [pairToken,setPairToken]=useState('');
  const [accountSearch,setAccountSearch]=useState('');
  const [accountRole,setAccountRole]=useState('');
  const [editingAccount,setEditingAccount]=useState<string|null>(null);
  const [accounts,setAccounts]=useState<Account[]>([]);
  const [inviteRole,setInviteRole]=useState<Role>('parent');
  const [inviteDelivery,setInviteDelivery]=useState<'email'|'link'>('link');
  const [invitationLink,setInvitationLink]=useState('');
  const [photos,setPhotos]=useState<number[]>([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [tab,setTab]=useState('Overview');
  const [filter,setFilter]=useState('');
  const [editing,setEditing]=useState<Student|null>(null);
  const [closeConfirmation,setCloseConfirmation]=useState<number|null>(null);
  const [lessonCamera,setLessonCamera]=useState(false);
  const [ready,setReady]=useState(false);
  const video=useRef<HTMLVideoElement>(null);
  const stream=useRef<MediaStream|null>(null);

  async function refresh(day?:string) {
    setData(await api<Dashboard>('dashboard'+(day?'?day='+encodeURIComponent(day):'')));
  }
  async function loadOverview(day:string) {
    const encoded=encodeURIComponent(day);
    const [byDate,sessions,monthRows,report]=await Promise.all([
      api<Dashboard>('dashboard?day='+encoded),
      api<LessonList>('lessons?day='+encoded),
      api<CalendarDay[]>('attendance-calendar?month='+encoded),
      api<typeof reports>('subject-report'),
    ]);
    setData(byDate);setLessonList(sessions);setCalendar(monthRows);setOverviewLesson(null);
    setReports(report);setTab('Overview');
  }
  async function loadPortal() {
    const current=await api<Dashboard>('dashboard');
    await loadOverview(current.day);
  }
  useEffect(()=>{
    const readInvitation = () => {
      const params=new URLSearchParams(window.location.hash.slice(1));
      setInviteToken(params.get('invite') || '');
      setResetToken(params.get('reset') || '');
    };
    readInvitation();
    window.addEventListener('hashchange', readInvitation);
    loadPortal().catch(error=>{if(error.message!=='Please sign in.') setNotice(error.message);}).finally(()=>setLoading(false));
    return () => window.removeEventListener('hashchange', readInvitation);
  },[]);
  useEffect(()=>{
    setInviteInfo(null);
    setInviteError('');
    if(!inviteToken)return;
    let current=true;
    api<{email:string;role:Role;student_name?:string}>('activation-info',json('POST',{token:inviteToken}))
      .then(info=>{if(current)setInviteInfo(info);})
      .catch(error=>{if(current)setInviteError(error.message);});
    return ()=>{current=false;};
  },[inviteToken]);
  useEffect(()=>()=>{stream.current?.getTracks().forEach(track=>track.stop());stream.current=null;},[tab, lessonCamera, lessonId]);
  useEffect(()=>{if(tab!=='Accounts')setInvitationLink('');},[tab]);

  // Keep attendance and device sync status current without changing the selected lesson or date.
  useEffect(()=>{
    setLiveRefreshError(false);
    if(!data||busy||!['Overview','Sessions','Devices'].includes(tab))return;
    if(tab==='Devices'&&data.role!=='admin')return;
    const controller=new AbortController();
    const options={signal:controller.signal};
    const day=encodeURIComponent(data.day);
    let inFlight=false;
    async function poll(){
      if(inFlight||document.hidden)return;
      inFlight=true;
      try{
        if(tab==='Devices'){
          const result=await api<CameraDevice[]>('camera-devices',options);
          if(!controller.signal.aborted)setDevices(result);
        }else if(tab==='Sessions'){
          const [sessions,studentTotals]=await Promise.all([
            api<LessonList>('lessons?day='+day,options),
            api<LessonTotal[]>('lesson-totals',options),
          ]);
          if(!controller.signal.aborted){
            setLessonList(sessions);setTotals(studentTotals);
            setLessonId(current=>sessions.lessons.some(lesson=>lesson.id===current)?current:sessions.lessons[0]?.id??null);
          }
        }else{
          const [dashboard,sessions,monthRows,report]=await Promise.all([
            api<Dashboard>('dashboard?day='+day,options),
            api<LessonList>('lessons?day='+day,options),
            api<CalendarDay[]>('attendance-calendar?month='+day,options),
            api<typeof reports>('subject-report',options),
          ]);
          if(!controller.signal.aborted){setData(dashboard);setLessonList(sessions);setCalendar(monthRows);setReports(report);}
        }
        if(!controller.signal.aborted)setLiveRefreshError(false);
      }catch{
        if(!controller.signal.aborted)setLiveRefreshError(true);
      }finally{inFlight=false;}
    }
    const timer=window.setInterval(()=>void poll(),5000);
    return ()=>{window.clearInterval(timer);controller.abort();};
  },[data?.username,data?.role,data?.day,tab,busy]);

  async function run(action:()=>Promise<void>) {
    setBusy(true);
    setNotice('');
    try { await action(); } catch(error) { setNotice(error instanceof Error ? error.message : 'Request failed.'); }
    finally { setBusy(false); }
  }
  function formAction(event:FormEvent<HTMLFormElement>, action:(form:FormData)=>Promise<void>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    void run(()=>action(form));
  }
  async function camera() {
    await run(async()=>{
      if(stream.current) return;
      stream.current=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
      if(!video.current) {stream.current.getTracks().forEach(track=>track.stop());stream.current=null;return;}
      video.current.srcObject=stream.current;
      await video.current.play();
      setReady(true);
    });
  }
  function snapshot() {
    const source=video.current;
    if(!source?.videoWidth) throw new Error('Enable the camera first.');
    const image=document.createElement('canvas');
    image.width=Math.min(960,source.videoWidth);
    image.height=Math.round(source.videoHeight*image.width/source.videoWidth);
    image.getContext('2d')?.drawImage(source,0,0,image.width,image.height);
    return image;
  }
  if(loading) return <main className="sign"><p>Loading Live Trace…</p></main>;
  if(resetToken) return <main className="sign"><section className="card"><p className="brand">LIVE TRACE</p><h1>Choose a new password</h1>
      <form onSubmit={event=>formAction(event,async fields=>{
        await api('password-reset/complete',json('POST',{...Object.fromEntries(fields),token:resetToken}));
        window.history.replaceState(null,'',window.location.pathname);
        setResetToken('');setForgot(false);setNotice('Password changed. Sign in again.');
      })}><label>Email<input type="email" name="username" required/></label><label>New password<input type="password" name="password" minLength={10} autoComplete="new-password" required/></label><button disabled={busy}>Reset password</button></form>
      <p role="status">{notice}</p></section></main>;
  if(!data && forgot) return <main className="sign"><section className="card"><p className="brand">LIVE TRACE</p><h1>Reset your password</h1><p>Enter the email associated with your account.</p>
      <form onSubmit={event=>formAction(event,async fields=>{
        await api('password-reset',json('POST',Object.fromEntries(fields)));
        setNotice('If this account can be reset, a link will arrive by email.');
      })}><label>Email<input type="email" name="email" required/></label><button disabled={busy}>Send reset link</button></form>
      <button className="text-button" onClick={()=>{setForgot(false);setNotice('');}}>Back to sign in</button><p role="status">{notice}</p></section></main>;
  if(inviteToken) return <main className="sign"><section className="card"><p className="brand">LIVE TRACE</p><h1>Activate your account</h1>
    {inviteError?<p role="alert">{inviteError} Ask your administrator for a new link.</p>:!inviteInfo?<p role="status">Checking your invitation…</p>:<>
      <p>Choose a password for your {roleNames[inviteInfo.role].toLowerCase()} account.</p>
      {inviteInfo.student_name&&<p>Parent of <strong>{inviteInfo.student_name}</strong></p>}
      <form onSubmit={event=>formAction(event,async fields=>{
        const password=fields.get('password');
        await api('activate',json('POST',{username:inviteInfo.email,password,token:inviteToken}));
        window.history.replaceState(null,'',window.location.pathname);
        setInviteToken('');
        try {
          await api('login',json('POST',{username:inviteInfo.email,password}));
          await loadPortal();
        } catch {
          setData(null);
          setNotice('Your account is activated. Sign in with your email and new password.');
        }
      })}><label>Invited email<input name="username" type="email" value={inviteInfo.email} readOnly autoComplete="username"/></label>
      <label>New password<input name="password" type="password" minLength={10} autoComplete="new-password" required/></label>
      <button disabled={busy}>{busy?'Activating…':'Activate and sign in'}</button></form>
    </>}
    <p role="status">{notice}</p></section></main>;
  if(!data) return <main className="sign"><section className="card"><p className="brand">LIVE TRACE</p><h1>Attendance portal</h1><p>Sign in to your school account.</p><form onSubmit={event=>formAction(event,async fields=>{
    await api('login',json('POST',Object.fromEntries(fields)));
    await loadPortal();
  })}><label>Username<input name="username" autoComplete="username" required/></label><label>Password<input name="password" type="password" autoComplete="current-password" required/></label><button disabled={busy}>{busy?"Signing in…":"Sign in"}</button></form><button className="text-button" onClick={()=>{setForgot(true);setNotice('');}}>Forgot password?</button><p role="status">{notice}</p></section></main>;

  const admin=data.role==='admin';
  const canRecord=admin||data.role==='teacher';
  const canExport=canRecord||data.role==='manager';
  const showRegisterActions=admin&&(tab==='Students'||data.day===data.today);
  async function refreshAccounts() { setAccounts(await api<Account[]>('accounts')); }
  async function refreshDrafts() { setDrafts(await api<InviteDraft[]>('invite-drafts')); }
  async function refreshTotals() {
    setTotals(await api<LessonTotal[]>('lesson-totals'));
  }
  const rows=data.rows.filter(row=>
    (!statusFilter||row.status===statusFilter)&&[row.id,row.name,row.grade,row.status].join(' ').toLowerCase().includes(filter.trim().toLowerCase())
  );
  const counts=['Present','Late','Absent','Pending'].map(status=>({status,count:data.rows.filter(row=>row.status===status).length}));
  const checkedIn=counts[0].count+counts[1].count;
  const attendanceRate=data.rows.length ? Math.round(100*checkedIn/data.rows.length)+'%' : '—';
  const presentRate=checkedIn ? Math.round(100*counts[0].count/checkedIn)+'%' : '—';
  const dateLabel=new Intl.DateTimeFormat('en',{month:'short',day:'numeric',timeZone:'UTC'});
  const longDate=new Intl.DateTimeFormat('en',{weekday:'long',month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
  const shownDate=longDate.format(new Date(data.day+'T12:00:00Z'));
  const trend=Array.from({length:windowDays},(_,i)=>{
    const point=new Date(data.day+'T12:00:00Z');
    point.setUTCDate(point.getUTCDate()+i-windowDays+1);
    const day=point.toISOString().slice(0,10);
    const events=data.history.filter(h=>h.day===day);
    const present=events.find(h=>h.status==='Present')?.count||0;
    const late=events.find(h=>h.status==='Late')?.count||0;
    return {day,label:dateLabel.format(point),present,late,total:present+late};
  });
  const peak=Math.max(1,...trend.map(point=>point.total));
  const periodTotal=trend.reduce((total,point)=>total+point.total,0);
  const refreshLessons=async(day:string)=>{
    const [result,scheduled]=await Promise.all([api<LessonList>('lessons?day='+encodeURIComponent(day)),api<typeof planned>('planned-lessons?day='+encodeURIComponent(day))]);
    setPlanned(scheduled);
    setLessonList(result);
    setLessonId(current=>result.lessons.some(lesson=>lesson.id===current)?current:result.lessons[0]?.id??null);
  };
  const sumTotals=totals.reduce((total,row)=>({lessons:total.lessons+row.lessons,present:total.present+row.present,late:total.late+row.late,absent:total.absent+row.absent}),{lessons:0,present:0,late:0,absent:0});
  const lesson=lessonList?.lessons.find(item=>item.id===lessonId);
  const lessonRows=(lesson?.students||[]).filter(student=>
    (!lessonFilter||student.status===lessonFilter)&&
    (student.name+' '+student.id).toLowerCase().includes(lessonSearch.trim().toLowerCase())
  );
  const openSession=(day:string)=>run(async()=>{
    setLessonCamera(false);setReady(false);await Promise.all([refresh(day),refreshLessons(day),refreshTotals()]);setTab('Sessions');
  });
  const analytics=<section className="card attendance-chart">
    <div className="section-head"><div><h2>Daily check-in activity</h2><p>{dateLabel.format(new Date(trend[0].day+'T12:00:00Z'))} – {dateLabel.format(new Date(data.day+'T12:00:00Z'))} · {periodTotal} check-ins</p></div>
      <label>Period<select value={windowDays} onChange={event=>setWindowDays(Number(event.target.value))}><option value={7}>7 days</option><option value={14}>14 days</option><option value={30}>30 days</option></select></label></div>
    <div className="chart-metrics"><div><small>Checked in · selected date</small><strong>{checkedIn} / {data.rows.length}</strong></div><div><small>Attendance · selected date</small><strong>{attendanceRate}</strong></div><div><small>Present · among arrivals</small><strong>{presentRate}</strong></div></div>
    <div className="chart-key"><span><i/>Present</span><span><i/>Late</span></div>
    <div className="timeline" style={{gridTemplateColumns:'repeat('+windowDays+', minmax(48px, 1fr))'}}>
      {trend.map(point=><button type="button" key={point.day} aria-current={point.day===data.day?'date':undefined} aria-label={point.label+': '+point.present+' present, '+point.late+' late. Open class sessions.'} onClick={()=>openSession(point.day)}>
        <span>{point.total||'–'}</span><span className="bar-track"><span className="bar-late" style={{height:point.late/peak*100+'%'}}/><span className="bar-present" style={{height:point.present/peak*100+'%'}}/></span><small>{point.label}</small>
      </button>)}
    </div>
    <p className="chart-note">{periodTotal ? 'Select a day to see its class sessions.' : 'No check-ins in this period. Select a day to see its class sessions.'}</p>
  </section>;
  const monthStart=utcDay(data.day);
  monthStart.setUTCDate(1);
  const firstCell=new Date(monthStart);
  firstCell.setUTCDate(1-monthStart.getUTCDay());
  const lastDay=new Date(monthStart);
  lastDay.setUTCMonth(lastDay.getUTCMonth()+1,0);
  const cellCount=Math.ceil((lastDay.getUTCDate()+monthStart.getUTCDay())/7)*7;
  const calendarCells=Array.from({length:cellCount},(_,index)=>{
    const cell=new Date(firstCell);
    cell.setUTCDate(firstCell.getUTCDate()+index);
    return {day:dayKey(cell),number:cell.getUTCDate(),sameMonth:cell.getUTCMonth()===monthStart.getUTCMonth()};
  });
  const monthly=calendar.reduce((total,day)=>({lessons:total.lessons+day.lessons,present:total.present+day.present,late:total.late+day.late,absent:total.absent+day.absent,pending:total.pending+day.pending}),{lessons:0,present:0,late:0,absent:0,pending:0});
  const selectedDay=calendar.find(day=>day.day===data.day);
  const dayLessons=(lessonList?.lessons||[]);
  const breakdown=(d:CalendarDay)=>d.lessons+(d.lessons===1?' lesson':' lessons')+' · '+d.present+' present'+(d.late?' (includes '+d.late+' late)':'')+' · '+d.absent+' absent'+(d.pending?' · '+d.pending+' pending':'');
  const changeMonth=(offset:number)=>{
    const date=new Date(monthStart);
    date.setUTCMonth(date.getUTCMonth()+offset);
    void run(()=>loadOverview(dayKey(date)));
  };
  const overviewCalendar=<>
    <div className="overview-metrics">
      <div className="card"><span>Lessons this month</span><strong>{monthly.lessons}</strong><small>{monthly.present+monthly.absent+monthly.pending} total records{monthly.pending?' · '+monthly.pending+' pending':''}</small></div>
      <div className="card"><span>Present this month</span><strong>{monthly.present}</strong>{monthly.late>0&&<small>Includes {monthly.late} late</small>}</div>
      <div className="card"><span>Absent this month</span><strong>{monthly.absent}</strong></div>
      <div className="card"><span>Attendance rate{monthly.pending>0?" (excludes pending)":""}</span><strong>{monthly.present+monthly.absent?Math.round(100*monthly.present/(monthly.present+monthly.absent))+'%':'—'}</strong></div>
    </div>
    <div className="overview-grid">
      <section className="card overview-calendar">
        <h2>Attendance calendar</h2>

        <div className="month-nav"><button type="button" aria-label="Previous month" disabled={busy} onClick={()=>changeMonth(-1)}>‹</button>
          <strong>{new Intl.DateTimeFormat('en',{month:'long',year:'numeric',timeZone:'UTC'}).format(monthStart)}</strong>
          <button type="button" aria-label="Next month" disabled={busy} onClick={()=>changeMonth(1)}>›</button>
          <button type="button" disabled={busy} onClick={()=>run(()=>loadOverview(data.today))}>Today</button></div>
        <div className="month-grid">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day=><span className="weekday" key={day}>{day}</span>)}
          {calendarCells.map(cell=>{if(!cell.sameMonth)return <span key={cell.day} aria-hidden="true"/>;const summary=calendar.find(day=>day.day===cell.day);return <button type="button" key={cell.day} disabled={busy} className={'calendar-cell'+(cell.day===data.day?' selected-day':'')} aria-pressed={cell.day===data.day} aria-label={longDate.format(utcDay(cell.day))+(summary?' · '+breakdown(summary):' · No lessons')} onClick={()=>run(()=>loadOverview(cell.day))}><strong>{cell.number}</strong>{summary&&<small>{summary.lessons} <span>{summary.lessons===1?'lesson':'lessons'}</span></small>}</button>;})}
        </div>
      </section>
      <section className="card overview-day"><h2>{shownDate}</h2>
        <p>{selectedDay?breakdown(selectedDay)+' · '+(selectedDay.present+selectedDay.absent+selectedDay.pending)+' total records':'No lessons recorded for this date.'}</p>
        {dayLessons.map(item=>{
          const late=item.students.filter(student=>student.status==='Late').length;
          const present=item.students.filter(student=>student.status==='Present').length+late;
          const absent=item.students.filter(student=>student.status==='Absent').length;
          const pending=item.students.length-present-absent;
          const expanded=overviewLesson===item.id;
          return <div key={item.id}>
            <button className="overview-session" type="button" aria-expanded={expanded} onClick={()=>setOverviewLesson(expanded?null:item.id)}>
              <span><strong>{item.title}</strong><small>{localTime(item.opened)} · {item.grade}</small><small>{expanded?'Hide details ↑':'Show details ↓'}</small></span>
              <span><small>{present} present</small>{late>0&&<small className="pill late">Incl. {late} late</small>}<small>{absent} absent</small>{pending>0&&<small>{pending} pending</small>}</span>
            </button>
            {expanded&&<div className="table-wrap"><table><thead><tr><th>Student ({item.students.length})</th><th>Status</th></tr></thead><tbody>{item.students.map(student=><tr key={student.id}><td>{student.name}</td><td><span className={'pill '+student.status.toLowerCase()}>{student.status}</span></td></tr>)}</tbody></table></div>}
          </div>;
        })}
      </section>
    </div>
  </>;
  return <div className="shell">
    <aside><p className="brand">LIVE TRACE</p><small>{roleNames[data.role]} portal</small><nav>
      {(admin?['Overview','Students','Devices','Accounts','Sessions','Timetable','Settings']:data.role==='teacher'?['Overview','Sessions','Timetable']:['Overview','Sessions','Timetable']).map(item=><button key={item} className={tab===item?'selected':''} onClick={()=>{setTab(item);setLessonCamera(false);setFilter('');setStatusFilter('');setReady(false);setNotice('');setEditing(null);setPairToken('');if(item==='Overview')void run(()=>loadOverview(data.day));if(item==='Students')void run(()=>refresh());if(item==='Accounts')void run(async()=>{await Promise.all([refreshAccounts(),refreshDrafts()]);setStudentOptions((await api<Dashboard>('dashboard')).rows.filter(row=>row.active===1));});if(item==='Devices')void run(async()=>setDevices(await api<typeof devices>('camera-devices')));if(item==='Sessions')void run(async()=>{await Promise.all([refreshLessons(data.day),refreshTotals()]);});if(item==='Timetable')void run(async()=>{const result=await api<Record<string,string[][]>>('timetable');setTimetable(result);setTableGrade(Object.keys(result)[0]||'');});}}>{item}</button>)}
    </nav><button className="signout" onClick={()=>run(async()=>{await api('logout',{method:'POST'});window.location.replace('/');})}>Sign out</button></aside>
    <main><header><div><p className="eyebrow">ATTENDANCE MANAGEMENT</p><h1>{tab}</h1></div>{tab==='Overview'&&<label>Attendance date<input type="date" value={data.day} onChange={event=>{const day=event.target.value;if(day)void run(()=>loadOverview(day));}}/></label>}</header>
    {notice&&<p className="notice" role="status">{notice}</p>}
    {liveRefreshError&&<p className="notice" role="status">Live refresh unavailable. Showing the last loaded data; retrying automatically.</p>}
    {['Overview','Sessions','Devices'].includes(tab)&&<p>Times are shown in your device's timezone. Attendance dates use {data.school_timezone||'Africa/Cairo'}.</p>}
    {tab==='Overview'&&data.role==='parent'&&<section className="card"><h2>My child</h2>
      {data.linked_students?.length?data.linked_students.map(child=>{
        const attendance=data.rows.find(row=>row.id===child.id);
        return <div key={child.id} className="section-head"><div><strong>{child.name}</strong><p>{child.grade} · {child.id}</p></div>{attendance&&<div><span className={'pill '+attendance.status.toLowerCase()}>{attendance.status}</span><p>Arrival {localTime(attendance.arrival,true)}</p></div>}</div>;
      }):<p>No student is linked to your parent account. Ask the school administrator to link your child.</p>}
    </section>}
    {tab==='Overview'&&reports.length>0&&<section className="card subject-report">
      <h2>{data.role==='teacher'?'Class attendance · '+reports[0].grade:'Attendance by subject'}</h2>
      <p>All closed lessons · Select an absence count to see dates and start times.</p>
      {reports.map(person=>{
        const present=person.subjects.reduce((n,x)=>n+x.present,0);
        const absent=person.subjects.reduce((n,x)=>n+x.absences.length,0);
        return <article key={person.id}>
          <div className="report-heading"><strong>{person.name} · {person.grade}</strong>
          <span>{present} present · {absent} absent · {present+absent?Math.round(100*present/(present+absent))+'% attendance':'No closed lessons'}</span></div>
          {person.subjects.length?<table><thead><tr><th>Subject</th><th>Lessons</th><th>Present</th><th>Absent</th></tr></thead>
          <tbody>{person.subjects.map(x=><tr key={x.title}><td>{x.title}</td><td>{x.present+x.absences.length}</td><td>{x.present}</td>
          <td>{x.absences.length?<details><summary>{x.absences.length}</summary>{x.absences.map((date,i)=><button type="button" key={i} onClick={()=>run(async()=>{await loadOverview(schoolDateFor(date,data.school_timezone||'Africa/Cairo'));document.querySelector('.overview-day')?.scrollIntoView({block:'start'});})}>{localDateTime(date)}</button>)}</details>:0}</td></tr>)}</tbody></table>:<p>No subjects assigned.</p>}
        </article>;
      })}
    </section>}
    {tab==='Overview'&&(data.role!=='parent'||Boolean(data.linked_students?.length))&&overviewCalendar}
    {tab==='Overview'&&(admin||data.role==='manager')&&<details className="card"><summary>Daily attendance check-ins</summary>{analytics}</details>}
    {((tab==='Overview'&&(admin||data.role==='manager'))||tab==='Students')&&<section className="card"><div className="section-head"><h2>{tab==='Students'?'Student directory':'Daily register'}</h2><input aria-label="Search records" placeholder="Search records" value={filter} onChange={event=>setFilter(event.target.value)}/><select aria-label="Filter by attendance status" value={statusFilter} onChange={event=>setStatusFilter(event.target.value)}><option value="">All statuses</option>{counts.map(({status})=><option key={status}>{status}</option>)}</select>{canExport&&tab==='Overview'&&<><a className="button" href={'/api/export?day='+data.day}>Excel</a><button type="button" onClick={()=>window.print()}>Print / PDF</button></>}</div>
      <div className="table-wrap"><table><thead><tr><th>Student</th><th>ID</th><th>Grade</th><th>Arrival</th><th>Status</th>{showRegisterActions&&<th>Actions</th>}</tr></thead><tbody>{rows.map(row=><tr key={row.id}><td>{row.name}</td><td>{row.id}</td><td>{row.grade||'—'}</td><td>{localTime(row.arrival,true)}</td><td><span className={'pill '+row.status.toLowerCase()}>{row.status}</span></td>{showRegisterActions&&<td className="row-actions">{row.active===1&&(tab==='Students'?<><button onClick={()=>run(async()=>{setPhotos(await api<number[]>('students/'+encodeURIComponent(row.id)+'/photos'));setEditing(row);})}>Edit / photos</button><button onClick={()=>{if(window.confirm('Archive this student and remove their face templates?'))void run(async()=>{await api('students/'+encodeURIComponent(row.id),{method:'DELETE'});await refresh();});}}>Archive</button></>:!row.arrival&&<button disabled={busy} onClick={()=>run(async()=>{const result=await api<{message:string}>('manual/'+encodeURIComponent(row.id),{method:'POST'});await refresh();setNotice(result.message);})}>Record today</button>)}</td>}</tr>)}{rows.length===0&&<tr><td colSpan={showRegisterActions?6:5}>{filter||statusFilter?'No records match these filters.':'No attendance records for this date.'}</td></tr>}</tbody></table></div></section>}
    {admin&&tab==='Students'&&<section className="card"><h2>{editing?'Edit student':'Register a student'}</h2><form key={editing?.id||'new'} onSubmit={event=>formAction(event,async fields=>{
      if(editing) await api('students/'+encodeURIComponent(editing.id),json('PATCH',Object.fromEntries(fields)));
      else await api('students',{method:'POST',body:fields});
      setEditing(null);await refresh();setNotice('Student saved. Paired cameras will synchronize the updated class gallery.');
    })}>
      {!editing&&<label>Student ID<input name="id" maxLength={40} required/></label>}
      <label>Full name<input name="name" defaultValue={editing?.name} required/></label>
      <label>Grade<input name="grade" defaultValue={editing?.grade}/></label>
      <label>Parent username<input name="guardian" defaultValue={editing?.guardian||''}/></label>
      {!editing&&<label>Face photos (1–10)<input type="file" name="photos" accept="image/*" capture="user" multiple required/></label>}
      <button disabled={busy}>Save student</button>{editing&&<button type="button" onClick={()=>setEditing(null)}>Cancel</button>}
    </form></section>}
    {admin&&tab==='Students'&&editing&&<section className="card"><h2>Enrolled photos for {editing.name}</h2><p>New photos are available to paired cameras after their next successful sync. Refresh rebuilds this student's face templates from their saved photos.</p>
      {photos.length>0&&<button type="button" disabled={busy} onClick={()=>run(async()=>{
        const result=await api<{count:number}>('students/'+encodeURIComponent(editing.id)+'/refresh-face',{method:'POST'});
        setNotice(result.count+' face template(s) refreshed. Cameras will synchronize the update.');
      })}>Refresh face templates</button>}
      <div className="photo-grid">{photos.map(id=><img key={id} src={'/api/photos/'+id} alt="Enrolled face photo"/>)}</div>
      {photos.length===0&&<p>No photo previews saved yet.</p>}
      <form onSubmit={event=>formAction(event,async fields=>{
        const path='students/'+encodeURIComponent(editing.id)+'/photos';
        await api(path,{method:'POST',body:fields});
        setPhotos(await api<number[]>(path));setNotice('Photos added. Cameras will synchronize the update.');
      })}><label>Add more photos (1–10 per upload)<input type="file" name="photos" accept="image/*" multiple required/></label><button disabled={busy}>Upload photos</button></form>
    </section>}
    {tab==='Sessions'&&<>
      <section className="card"><div className="section-head"><div><h2>Class sessions</h2><p>{shownDate}</p></div>
      <label>Session date<input type="date" value={data.day} onChange={event=>{const day=event.target.value;if(day)void openSession(day);}}/></label></div>
      {canRecord&&<form onSubmit={event=>formAction(event,async fields=>{
        const created=await api<{id:number}>('lessons',json('POST',Object.fromEntries(fields)));
        const today=(await api<Dashboard>('dashboard')).day;await refresh(today);
        await refreshLessons(today);setLessonId(created.id);setNotice('Class session opened.');
      })}>
        <label>Lesson title<input name="title" maxLength={100} required placeholder="e.g. Mathematics · Period 2"/></label>
        {admin?<><label>Grade or class<input name="grade" maxLength={40} required/></label><label>Subject (optional)<input name="subject" maxLength={80}/></label></>:
          <><p>Class {lessonList?.scope}</p><label>Assigned subject<select name="subject" required defaultValue=""><option value="" disabled>Choose a subject</option>{lessonList?.subjects.map(subject=><option key={subject}>{subject}</option>)}</select></label></>}
        <button disabled={busy||(!admin&&!lessonList?.subjects.length)}>Open session now</button>
      </form>}
      {lessonList?.lessons.length?<label>Choose a lesson<select value={lessonId??''} onChange={event=>{setLessonCamera(false);setReady(false);setLessonFilter('');setLessonSearch('');setLessonId(Number(event.target.value));}}>
        {lessonList.lessons.map(item=><option key={item.id} value={item.id}>{localTime(item.opened)} · {item.title} · {item.grade} · {item.closed?'Closed':'Open'}</option>)}
      </select></label>:<p>No class sessions for this date.</p>}</section>
      <section className="card"><div className="section-head"><div><h2>Planned lessons</h2><p>Week 13 timetable · Scheduled entries have no attendance until a session is opened.</p></div><button type="button" disabled={busy} onClick={()=>openSession('2026-12-13')}>View Week 13</button></div>
      {planned.length?<div className="table-wrap"><table><thead><tr><th>Time</th><th>Class</th><th>Subject</th><th>Teacher</th>{canRecord&&<th>Session</th>}</tr></thead><tbody>
        {planned.map(entry=><tr key={entry.grade+'-'+entry.periods}><td>{entry.start}–{entry.end}</td><td>{entry.grade}</td><td>{entry.title}</td><td>{entry.teacher}</td>
          {canRecord&&<td><button type="button" disabled={busy} onClick={()=>{if(window.confirm('Open this lesson as a session for today?'))void run(async()=>{
            const created=await api<{id:number}>('lessons',json('POST',{title:entry.title,grade:entry.grade,subject:entry.title}));
            await refresh(data.today);await refreshLessons(data.today);setLessonId(created.id);setNotice('Class session opened for today.');
          });}}>Open today</button></td>}</tr>)}
        </tbody></table></div>:<p>No timetable entries for this date.</p>}</section>
      <section className="card"><h2>Attendance totals by student</h2><p>All closed lessons</p>

        <div className="table-wrap"><table><thead><tr><th>Student</th><th>Class</th><th>Lessons</th><th>Present</th><th>Of which late</th><th>Absent</th><th>Attendance</th></tr></thead><tbody>
        {totals.map(row=><tr key={row.id}><td>{row.name}</td><td>{row.grade}</td><td>{row.lessons}</td><td>{row.present}</td><td>{row.late}</td><td>{row.absent}</td><td>{(row.present*100/row.lessons).toFixed(1)}%</td></tr>)}
        {!totals.length&&<tr><td colSpan={7}>No closed lessons in this view.</td></tr>}
        </tbody>{totals.length>0&&<tfoot><tr><th colSpan={2}>Total attendance records</th><th>{sumTotals.lessons}</th><th>{sumTotals.present}</th><th>{sumTotals.late}</th><th>{sumTotals.absent}</th><th>{(100*sumTotals.present/sumTotals.lessons).toFixed(1)}%</th></tr></tfoot>}</table></div></section>
      {lesson&&<section className="card lesson-card"><div className="section-head lesson-head"><div><span className={'pill '+(lesson.closed?'absent':'present')}>{lesson.closed?'Closed':'Open'}</span><h2>{lesson.title}</h2>
        <p>Class {lesson.grade} · Started {localTime(lesson.opened)}{lesson.closed?' · Closed at '+localTime(lesson.closed):''} · Late after {lesson.grace_minutes??10} min</p></div>
        {lesson.editable&&!lesson.closed&&<div className="row-actions"><button type="button" disabled={busy} onClick={()=>{setReady(false);setLessonCamera(!lessonCamera);}}>{lessonCamera?'Hide camera':'Browser camera (fallback)'}</button><button className="close-lesson" type="button" disabled={busy} onClick={()=>setCloseConfirmation(lesson.id)}>Close session</button></div>}
      </div>
      {!lesson.closed&&<p role="status">Paired Raspberry Pi cameras for this class can check students in automatically. Attendance updates every 5 seconds.</p>}
      {lesson.editable&&!lesson.closed&&closeConfirmation===lesson.id&&<section className="lesson-confirm" aria-label="Confirm lesson closure">
        <strong>Close this lesson?</strong><p>Students without a check-in will be marked absent. Queued device events detected during this lesson may still arrive.</p>
        <div className="row-actions"><button type="button" disabled={busy} onClick={()=>setCloseConfirmation(null)}>Keep open</button>
        <button type="button" className="close-lesson" disabled={busy} onClick={()=>run(async()=>{
          await api('lessons/'+lesson.id+'/close',{method:'POST'});setCloseConfirmation(null);setLessonCamera(false);setReady(false);await refreshLessons(data.day);
        })}>Confirm closure</button></div>
      </section>}
      {lesson.editable&&!lesson.closed&&lessonCamera&&<div className="lesson-camera"><video ref={video} autoPlay playsInline muted/><div className="row-actions">
        <button disabled={busy||ready} onClick={camera}>Enable camera</button>
        <button disabled={busy||!ready} onClick={()=>run(async()=>{
          const result=await api<{message:string}>('lessons/'+lesson.id+'/camera',json('POST',{image:snapshot().toDataURL('image/jpeg',0.85)}));
          await refreshLessons(data.day);setNotice(result.message);
        })}>Check in to this lesson</button>
      </div></div>}
      <div className="stats">{['Present','Late','Absent','Pending'].map(status=><div className={'card stat '+status.toLowerCase()} key={status}><span>{status}</span><strong>{lesson.students.filter(student=>student.status===status).length}</strong></div>)}</div>
      <div className="section-head lesson-tools">
        <input aria-label="Search lesson students" placeholder="Search student name or ID" value={lessonSearch} onChange={event=>setLessonSearch(event.target.value)}/>
        <select aria-label="Lesson attendance status" value={lessonFilter} onChange={event=>setLessonFilter(event.target.value)}><option value="">All statuses</option><option>Present</option><option>Late</option><option>Absent</option><option>Pending</option></select>
        {canExport&&<a className="button" href={'/api/lessons/'+lesson.id+'/export'}>Export lesson</a>}
      </div>
      <div className="table-wrap"><table><thead><tr><th>Student</th><th>Arrival</th><th>Status</th>{lesson.editable&&!lesson.closed&&<th>Action</th>}</tr></thead><tbody>
      {lessonRows.map(student=><tr key={student.id}><td>{student.name}</td><td>{localTime(student.arrived,true)}</td><td><span className={'pill '+student.status.toLowerCase()}>{student.status}</span></td>
      {lesson.editable&&!lesson.closed&&<td>{!student.arrived&&<button disabled={busy} onClick={()=>run(async()=>{
        await api('lessons/'+lesson.id+'/students/'+encodeURIComponent(student.id),{method:'POST'});await refreshLessons(data.day);
      })}>Mark present</button>}{student.arrived&&<button className="close-lesson" disabled={busy} onClick={()=>run(async()=>{
        await api('lessons/'+lesson.id+'/students/'+encodeURIComponent(student.id),{method:'DELETE'});await refreshLessons(data.day);
      })}>Undo check-in</button>}</td>}</tr>)}
      {!lessonRows.length&&<tr><td colSpan={lesson.editable&&!lesson.closed?4:3}>No students match these filters.</td></tr>}</tbody></table></div></section>}
    </>}
    {admin&&tab==='Devices'&&<section className="card"><h2>Classroom cameras</h2><p>Pair each Raspberry Pi with the exact class in its student profiles. Face templates synchronize automatically; status updates every 5 seconds.</p>
      <form onSubmit={event=>formAction(event,async fields=>{
        setPairToken('');
        const result=await api<{token:string}>('camera-devices',json('POST',Object.fromEntries(fields)));
        setPairToken(result.token);setDevices(await api<typeof devices>('camera-devices'));
      })}><label>Device name<input name="name" maxLength={80} required/></label>
      <label>Exact class<input name="grade" maxLength={40} required/></label><button disabled={busy}>Pair camera</button></form>
      {pairToken&&<><label>One-time setup token<input readOnly value={pairToken} onFocus={event=>event.target.select()}/></label><p>Set <code>LIVETRACE_DEVICE_TOKEN</code> to this token and <code>LIVETRACE_BACKEND_URL</code> to the reachable backend URL in the Pi's .env file.</p></>}
      <div className="table-wrap"><table><thead><tr><th>Device</th><th>Class</th><th>Last contact</th><th>Face templates</th><th>Last sync</th><th>Access</th></tr></thead><tbody>
      {devices.map(device=><tr key={device.id}><td>{device.name}</td><td>{device.grade}</td><td>{device.last_seen?localDateTime(device.last_seen):'Never connected'}</td><td><span className={'pill '+(device.sync_status==='synced'?'present':'pending')}>{device.sync_status==='synced'?'Up to date':device.sync_status==='pending'?'Update pending':'Not synced yet'}</span></td><td>{localDateTime(device.synced_at)}</td><td>
      <button disabled={busy} onClick={()=>{if(window.confirm('Revoke access for this camera?'))void run(async()=>{
        await api('camera-devices/'+device.id,{method:'DELETE'});setDevices(await api<typeof devices>('camera-devices'));
      });}}>Revoke</button></td></tr>)}{!devices.length&&<tr><td colSpan={6}>No paired cameras yet.</td></tr>}</tbody></table></div></section>}
    {tab==='Timetable'&&<section className="card"><div className="section-head"><div><h2>Grade 12 timetable</h2><p>Week 13 · 13–17 December 2026</p></div>
        {tableGrade&&<label>Class<select value={tableGrade} onChange={event=>setTableGrade(event.target.value)}>{Object.keys(timetable).map(grade=><option key={grade}>{grade}</option>)}</select></label>}
      </div>
      {!tableGrade&&<p>No timetable is assigned to this account.</p>}
      <div className="schedule-grid">{(timetable[tableGrade]||[]).map((day,index)=><article key={index}><h3>{['Sunday','Monday','Tuesday','Wednesday','Thursday'][index]}</h3>
        {day.map(line=>{const [period,title,teacher]=line.split('|');const slots=period.split('-').map(Number);const start=['07:45','08:25','09:05','09:45','10:45','11:25','12:05','12:45','13:40','14:20','14:55'];const end=['08:25','09:05','09:45','10:25','11:25','12:05','12:45','13:25','14:20','14:55','15:30'];return <div key={period} className="schedule-entry"><small>{start[slots[0]-1]}–{end[slots[slots.length-1]-1]}</small><strong>{title}</strong><span>{teacher}</span></div>;})}
      </article>)}</div></section>}
    {admin&&tab==='Accounts'&&<>
      <section className="card"><div className="section-head"><div><h2>Prepared invitations</h2><p>Save an email first. Sending is a separate action.</p></div><input aria-label="Search prepared invitations" placeholder="Search by name" value={draftSearch} onChange={event=>setDraftSearch(event.target.value)}/></div>
      <div className="table-wrap"><table><thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Email</th><th>Send</th></tr></thead><tbody>
      {drafts.filter(draft=>draft.name.toLowerCase().includes(draftSearch.trim().toLowerCase())).map(draft=><tr key={draft.id}><td>{draft.name}</td><td>{roleNames[draft.role]}{draft.subjects&&<small> · {draft.subjects.split("|").join(", ")}</small>}</td><td>{draft.status}</td><td>
      <form key={draft.email||'empty'} onSubmit={event=>formAction(event,async fields=>{
        await api('invite-drafts/'+encodeURIComponent(draft.id),json('PUT',Object.fromEntries(fields)));
        await refreshDrafts();setNotice('Email saved. Invitation is ready to send.');
      })}><input aria-label={'Email for '+draft.name} type="email" name="email" required defaultValue={draft.email||''} readOnly={draft.status!=='Draft'}/>{draft.status==='Draft'&&<button disabled={busy}>Save email</button>}</form></td>
      <td>{draft.email&&draft.status!=='Activated'&&<button disabled={busy} onClick={()=>{if(window.confirm('Send an invitation to '+draft.email+'?'))void run(async()=>{
        await api('invite-drafts/'+encodeURIComponent(draft.id)+'/send',{method:'POST'});await refreshDrafts();setNotice('Invitation sent.');
      });}}>{draft.status==='Sent'?'Resend':'Send invitation'}</button>}</td></tr>)}
      </tbody></table></div></section>
      <section className="card"><h2>Invite a user</h2><p>Choose the account role and delivery method. Invitations expire in 24 hours.</p>
      <form onSubmit={event=>formAction(event,async fields=>{
        setInvitationLink('');
        const result=await api<{email:string;invite_url?:string}>('invitations',json('POST',Object.fromEntries(fields)));
        setInvitationLink(result.invite_url||'');
        setNotice(result.invite_url?'Invitation link created for '+result.email+'.':'Invitation sent to '+result.email+'.');
      })}>
        <label>Email<input type="email" name="email" required/></label>
        <label>Role<select name="role" value={inviteRole} onChange={event=>setInviteRole(event.target.value as Role)}>
          {(['parent','manager','teacher','student'] as Role[]).map(role=><option key={role} value={role}>{roleNames[role]}</option>)}
        </select></label>
        {inviteRole==='teacher'&&<><label>Exact grade or class<input name="scope" required maxLength={100}/></label><label>Subjects (comma separated)<input name="subjects" required maxLength={400}/></label></>}
        {(inviteRole==='student'||inviteRole==='parent')&&<label>{inviteRole==='parent'?'Linked student (child)':'Student'}<select key={inviteRole} name="scope" required defaultValue=""><option value="" disabled>Select a student</option>
          {studentOptions.map(row=><option key={row.id} value={row.id} disabled={inviteRole==='parent'&&Boolean(row.guardian)}>{row.name} · {row.grade} · {row.id}{inviteRole==='parent'&&row.guardian?' (already linked)':''}</option>)}
        </select></label>}
        <label>Delivery<select name="delivery" value={inviteDelivery} onChange={event=>{setInviteDelivery(event.target.value as 'email'|'link');setInvitationLink('');}}><option value="link">Create shareable link</option><option value="email">Send by email</option></select></label>
        <button disabled={busy}>{inviteDelivery==='link'?'Create invitation link':'Send invitation'}</button>
      </form></section>
      {invitationLink&&<section className="card"><label>Invitation link<input readOnly value={invitationLink} onFocus={event=>event.target.select()}/></label><p>Share this link only with the intended recipient. It expires in 24 hours.</p></section>}
      <section className="card"><div className="section-head"><h2>Account control panel</h2>
        <input aria-label="Search accounts" placeholder="Search email or username" value={accountSearch} onChange={event=>setAccountSearch(event.target.value)}/>
        <select aria-label="Filter account role" value={accountRole} onChange={event=>setAccountRole(event.target.value)}><option value="">All roles</option>
          {(Object.keys(roleNames) as Role[]).map(role=><option key={role} value={role}>{roleNames[role]}</option>)}
        </select></div>
        <div className="table-wrap"><table><thead><tr><th>Account</th><th>Role</th><th>Status</th><th>Scope</th><th>Access controls</th></tr></thead><tbody>
        {accounts.filter(user=>(!accountRole||user.role===accountRole)&&user.username.includes(accountSearch.trim().toLowerCase())).map(user=><tr key={user.username}>
          <td>{user.username}</td><td>{roleNames[user.role]}</td><td><span className={'pill '+(user.enabled?'present':'absent')}>{user.enabled?'Active':'Disabled'}</span></td><td>{user.role==='parent'?(user.linked_students?.map(student=>`${student.name} (${student.id})`).join(', ')||'Unlinked'):user.scope||'—'}{user.subjects&&<small> · {user.subjects.split('|').join(', ')}</small>}</td>
          <td>{(user.protected??user.username==='admin')||user.username===data.username?'Protected':editingAccount===user.username?
            <><AccountEditor key={user.username} user={user} students={studentOptions} busy={busy} save={value=>run(async()=>{
                await api('accounts/'+encodeURIComponent(user.username),json('PATCH',value));
                await refreshAccounts();setStudentOptions((await api<Dashboard>('dashboard')).rows.filter(row=>row.active===1));setEditingAccount(null);setNotice('Account access updated.');
              })}/><button className="text-button" onClick={()=>setEditingAccount(null)}>Cancel</button></>:
            <button onClick={()=>setEditingAccount(user.username)}>Edit access</button>}
          {user.enabled&&user.username.includes('@')&&!user.username.endsWith('.test')&&<button type="button" disabled={busy} onClick={()=>{if(window.confirm('Email a sign-in link to '+user.username+'?'))void run(async()=>{
            await api('accounts/'+encodeURIComponent(user.username)+'/send-sign-in',{method:'POST'});setNotice('Sign-in link sent.');
          });}}>Send sign-in link</button>}</td>
        </tr>)}
        </tbody></table></div>
        {!accounts.some(user=>(!accountRole||user.role===accountRole)&&user.username.includes(accountSearch.trim().toLowerCase()))&&<p>No accounts match these filters.</p>}
      </section>
    </>}
    {admin&&tab==='Settings'&&<section className="card"><h2>Attendance policy</h2><p>Students are marked late after the grace period counted from the session's actual opening time. Changes apply to newly opened sessions.</p><form onSubmit={event=>formAction(event,async fields=>{await api('settings',json('PUT',{lesson_grace_minutes:Number(fields.get('lesson_grace_minutes'))}));await refresh();setNotice('Attendance policy saved.');})}><label>Lesson grace period (minutes)<input type="number" name="lesson_grace_minutes" min={0} max={180} step={1} defaultValue={data.lesson_grace_minutes??10} required/></label><button disabled={busy}>Save policy</button></form></section>}
    </main>
  </div>;
}
