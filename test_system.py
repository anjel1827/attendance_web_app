"""Browser-to-backend-to-device integration test using an isolated SQLite database.

Build the frontend with its default backend URL before running. Ports 3070 and
8070 must be free. Uses Microsoft Edge and synthetic face inference only.
"""
import importlib.util
import os
import re
import socket
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
import requests
import uvicorn
from playwright.sync_api import expect, sync_playwright


class SystemTest(unittest.TestCase):
    def test_enrollment_pairing_recognition_and_live_attendance(self):
        web = Path(os.getenv('LIVETRACE_WEB_DIR', Path(__file__).resolve().parent))
        backend_dir = Path(os.getenv('LIVETRACE_BACKEND_DIR', web.parent / 'live_attendance_ai'))
        raspberry_dir = Path(os.getenv('LIVETRACE_RASPBERRY_DIR', web.parent / 'resp_code'))
        sys.path.insert(0, str(raspberry_dir))
        from device_client import DeviceClient
        insightface = types.ModuleType('insightface')
        insightface_app = types.ModuleType('insightface.app')
        insightface_app.FaceAnalysis = object
        with patch.dict(sys.modules, {'insightface': insightface, 'insightface.app': insightface_app,
                                      'onnxruntime': types.ModuleType('onnxruntime')}):
            from recognition.pipeline import RecognitionPipeline
            from recognition.liveness import LivenessResult

        # Reserve the backend port before starting anything. Never use a running production instance.
        with socket.socket() as check:
            check.bind(('127.0.0.1',3070))
        listener = socket.socket()
        listener.bind(('127.0.0.1',8070))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.dict(os.environ, {'LIVETRACE_DB':str(root/'system.db'),
                                         'LIVETRACE_ADMIN_PASSWORD':'system-test-password',
                                         'LIVETRACE_ADMIN_EMAIL':'admin',
                                         'LIVETRACE_SCHOOL_TIMEZONE':'Africa/Cairo',
                                         'LIVETRACE_LEGACY_TIMEZONE':'UTC',
                                         'LIVETRACE_PUBLIC_ORIGIN':'http://127.0.0.1:3070',
                                         'LIVETRACE_ALLOW_INSECURE_HTTP':'1'}):
                spec = importlib.util.spec_from_file_location('system_backend', backend_dir/'api.py')
                backend = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(backend)

            first = np.zeros(512,dtype=np.float32)
            first[0] = 1
            second = np.roll(first,1)
            third = np.roll(first,2)

            # Keep actual enrollment decoding/validation/storage; replace only face inference.
            class SyntheticEngine:
                def detect_faces(self, frame):
                    mean=frame.mean()
                    return [first if mean<100 else second if mean<180 else third]
                def extract_embedding(self, face):
                    return face
            backend.load_model = lambda: types.SimpleNamespace(engine=SyntheticEngine())
            # Historical presentation data must not change the initial live view.
            historical = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
            with backend.database() as db:
                db.execute('INSERT INTO students VALUES(?,?,?,?,?,1)', ('historical','Historical sample','DEMO-65638E27',None,historical[:10]))
                db.execute('INSERT INTO lessons(title,grade,teacher,opened,closed,is_demo) VALUES(?,?,?,?,?,1)', ('Historical presentation','DEMO-65638E27','teacher',historical,historical))
                lesson_id = db.execute('SELECT id FROM lessons WHERE is_demo=1').fetchone()[0]
                db.execute('INSERT INTO lesson_roster(lesson,student) VALUES(?,?)', (lesson_id,'historical'))
            server = uvicorn.Server(uvicorn.Config(backend.app,log_level='error'))
            thread = threading.Thread(target=server.run,kwargs={'sockets':[listener]},daemon=True)
            thread.start()
            process = None
            try:
                deadline=time.monotonic()+10
                while not server.started and time.monotonic()<deadline:
                    time.sleep(.05)
                self.assertTrue(server.started)
                with (root/'frontend.log').open('w') as log:
                    process=subprocess.Popen(['node',str(web/'node_modules/next/dist/bin/next'),'start','--hostname','127.0.0.1','--port','3070'],cwd=web,stdout=log,stderr=subprocess.STDOUT)
                    deadline=time.monotonic()+30
                    while time.monotonic()<deadline:
                        try:
                            if requests.get('http://127.0.0.1:3070',timeout=1).ok:
                                break
                        except requests.RequestException:
                            pass
                        if process.poll() is not None:
                            self.fail('Frontend exited during startup.')
                        time.sleep(.2)
                    else:
                        self.fail('Frontend did not start.')

                    with sync_playwright() as playwright:
                        browser=playwright.chromium.launch(channel='msedge',headless=True)
                        try:
                            page=browser.new_page(timezone_id='Asia/Kolkata',locale='en-GB')
                            page.goto('http://127.0.0.1:3070')
                            page.get_by_label('Username',exact=True).fill('admin')
                            page.get_by_label('Password',exact=True).fill('system-test-password')
                            page.get_by_role('button',name='Sign in',exact=True).click()
                            expect(page.get_by_role('heading',name='Overview',exact=True)).to_be_visible(timeout=15000)
                            expect(page.get_by_role('navigation').get_by_role('button',name='Camera',exact=True)).to_have_count(0)
                            expect(page.get_by_role('button',name='View live attendance')).to_have_count(0)
                            expect(page.get_by_role('button',name='View presentation attendance')).to_have_count(0)
                            page.get_by_role('button',name='Students',exact=True).click()
                            for student_id,name,color in [('s1','Integration Alice',20),('s2','Integration Bob',200),('s3','Integration Charlie',120)]:
                                page.get_by_label('Student ID',exact=True).fill(student_id)
                                page.get_by_label('Full name',exact=True).fill(name)
                                page.get_by_label('Grade',exact=True).fill('Test Class')
                                encoded=cv2.imencode('.jpg',np.full((16,16,3),color,dtype=np.uint8))[1].tobytes()
                                page.get_by_label('Face photos (1–10)').set_input_files({'name':'synthetic.jpg','mimeType':'image/jpeg','buffer':encoded})
                                page.get_by_role('button',name='Save student',exact=True).click()
                                expect(page.get_by_role('row',name=re.compile(name))).to_be_visible(timeout=10000)
                            print('PASS: browser enrollment -> backend records and embeddings')

                            page.get_by_role('button',name='Devices',exact=True).click()
                            page.get_by_label('Device name').fill('Integration Pi')
                            page.get_by_label('Exact class').fill('Test Class')
                            page.get_by_role('button',name='Pair camera').click()
                            token=page.get_by_label('One-time setup token').input_value(timeout=10000)
                            device_row=page.get_by_role('row',name=re.compile('Integration Pi'))
                            expect(device_row.get_by_text('Not synced yet')).to_be_visible()
                            device=DeviceClient('http://127.0.0.1:8070',token,root/'pi.db')
                            pipeline=RecognitionPipeline()
                            pipeline.engine.load_model=lambda:None
                            pipeline.liveness.load_models=lambda:None
                            pipeline.initialize(remote=True)
                            device.poll(pipeline)
                            expect(device_row.get_by_text('Up to date')).to_be_visible(timeout=12000)
                            print('PASS: browser pairing -> Raspberry sync -> live sync status')

                            page.get_by_role('button',name='Students',exact=True).click()
                            page.get_by_role('row',name=re.compile('Integration Alice')).get_by_role('button',name='Edit / photos').click()
                            expect(page.get_by_role('heading',name='Edit student',exact=True)).to_be_visible(timeout=10000)
                            page.get_by_label('Full name',exact=True).fill('Integration Alice Updated')
                            page.get_by_role('button',name='Save student',exact=True).click()
                            expect(page.get_by_role('row',name=re.compile('Integration Alice Updated'))).to_be_visible()
                            page.get_by_role('button',name='Devices',exact=True).click()
                            expect(device_row.get_by_text('Update pending')).to_be_visible(timeout=10000)
                            device.poll(pipeline)
                            expect(device_row.get_by_text('Up to date')).to_be_visible(timeout=12000)
                            print('PASS: student edit invalidates and refreshes device gallery')

                            page.get_by_role('button',name='Settings',exact=True).click()
                            expect(page.get_by_label('Daily late cutoff')).to_have_count(0)
                            page.get_by_label('Lesson grace period (minutes)').fill('5')
                            page.get_by_role('button',name='Save policy').click()
                            expect(page.get_by_text('Attendance policy saved.',exact=True)).to_be_visible()
                            page.get_by_role('button',name='Sessions',exact=True).click()
                            page.get_by_label('Lesson title').fill('Integration Lesson')
                            page.get_by_label('Grade or class').fill('Test Class')
                            lesson=page.locator('.lesson-card')
                            opened_at=datetime.now(timezone.utc)-timedelta(minutes=12)
                            with patch.object(backend,'utc_now',return_value=opened_at):
                                page.get_by_role('button',name='Open session now').click()
                                expect(lesson.get_by_role('heading',name='Integration Lesson')).to_be_visible(timeout=10000)
                            alice=lesson.get_by_role('row',name=re.compile('Integration Alice Updated'))
                            bob=lesson.get_by_role('row',name=re.compile('Integration Bob'))
                            charlie=lesson.get_by_role('row',name=re.compile('Integration Charlie'))
                            expect(alice.get_by_text('Pending',exact=True)).to_be_visible()
                            device.poll(pipeline)
                            face=types.SimpleNamespace(bbox=np.array([0,0,10,10]),det_score=.99)
                            pipeline.engine.detect_faces=lambda _:[face]
                            pipeline.engine.extract_embedding=lambda _:first
                            pipeline.liveness.predict=lambda *_:LivenessResult(True,.99,'Real')
                            result=pipeline.process_frame(np.zeros((10,10,3),dtype=np.uint8))[0]
                            self.assertEqual(result.match.student_id,'s1')
                            self.assertEqual(result.match.name,'Integration Alice Updated')
                            alice_arrival=opened_at+timedelta(minutes=2)
                            self.assertTrue(device.queue_match(result,detected_at=alice_arrival))
                            pipeline.engine.extract_embedding=lambda _:second
                            late_result=pipeline.process_frame(np.zeros((10,10,3),dtype=np.uint8))[0]
                            self.assertEqual(late_result.match.student_id,'s3')
                            self.assertTrue(device.queue_match(late_result))
                            device.flush_events()
                            expect(alice.get_by_text('Present',exact=True)).to_be_visible(timeout=12000)
                            expect(charlie.get_by_text('Late',exact=True)).to_be_visible(timeout=12000)
                            expected_local=alice_arrival.astimezone(ZoneInfo('Asia/Kolkata')).strftime('%H:%M:%S')
                            expect(alice.get_by_role('cell',name=expected_local,exact=True)).to_be_visible()
                            expect(bob.get_by_text('Pending',exact=True)).to_be_visible()
                            page.get_by_role('button',name='Close session',exact=True).click()
                            page.get_by_role('button',name='Confirm closure').click()
                            expect(bob.get_by_text('Absent',exact=True)).to_be_visible(timeout=10000)
                            print('PASS: configurable grace, Present/Late/Absent and browser timezone conversion')
                            page.get_by_role('button',name='Overview',exact=True).click()
                            daily_register=page.locator('section.card').filter(has=page.get_by_role('heading',name='Daily register',exact=True))
                            daily_alice=daily_register.get_by_role('row',name=re.compile('Integration Alice Updated'))
                            expect(daily_alice.get_by_text('Present',exact=True)).to_be_visible(timeout=10000)
                            expect(daily_alice.get_by_role('cell',name=expected_local,exact=True)).to_be_visible()
                            expect(daily_register.get_by_role('row',name=re.compile('Integration Charlie')).get_by_text('Late',exact=True)).to_be_visible()
                            expect(daily_alice.get_by_role('button',name='Record today')).to_have_count(0)
                            print('PASS: Daily register reflects the same live attendance')
                            with backend.database() as db:
                                self.assertEqual(db.execute('SELECT count(*) FROM device_attendance_events').fetchone()[0],2)
                            page.get_by_role('button',name='Accounts',exact=True).click()
                            invite_form=page.locator('section.card').filter(has=page.get_by_role('heading',name='Invite a user',exact=True))
                            invite_form.get_by_label('Email',exact=True).fill('integration-parent@example.test')
                            invite_form.locator('select[name=role]').select_option('parent')
                            invite_form.locator('select[name=scope]').select_option('s1')
                            expect(invite_form.locator('select[name=delivery]')).to_have_count(0)
                            invite_form.get_by_role('button',name='Create invitation link').click()
                            link=page.get_by_label('Invitation link').input_value(timeout=10000)
                            parent_context=browser.new_context(timezone_id='Asia/Kolkata',locale='en-GB')
                            try:
                                parent=parent_context.new_page()
                                parent.goto(link)
                                expect(parent.get_by_text('Integration Alice Updated',exact=True)).to_be_visible(timeout=10000)
                                parent.get_by_label('New password').fill('parent-integration-password')
                                parent.get_by_role('button',name='Activate and sign in').click()
                                expect(parent.get_by_role('heading',name='My child',exact=True)).to_be_visible(timeout=15000)
                                expect(parent.get_by_text('Integration Alice Updated',exact=True).first).to_be_visible()
                                expect(parent.get_by_text('Integration Bob',exact=True)).to_have_count(0)
                                expect(parent.get_by_text('Integration Charlie',exact=True)).to_have_count(0)
                                parent.get_by_role('button',name='Sessions',exact=True).click()
                                parent_lesson=parent.locator('.lesson-card')
                                expect(parent_lesson.get_by_role('row',name=re.compile('Integration Alice Updated'))).to_be_visible(timeout=10000)
                                expect(parent_lesson.get_by_role('row',name=re.compile('Integration Bob|Integration Charlie'))).to_have_count(0)
                                print('PASS: parent invitation activation and child-only browser portal')
                            finally:
                                parent_context.close()
                        finally:
                            browser.close()
            finally:
                if process is not None:
                    process.terminate()
                    process.wait(timeout=10)
                server.should_exit=True
                thread.join(timeout=10)
                listener.close()


if __name__=='__main__':
    unittest.main()
