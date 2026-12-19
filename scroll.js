import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

export function scrolling(s,clean) {
    const path=GLib.find_program_in_path('wsf');
    if (!path) return;
    let last='',running=false,alive=true,queued=null,timeout=0;
    const tracker=Shell.WindowTracker.get_default();
    function apply(){
        if(!queued||running)return;
        const v=queued;queued=null;
        if(last===String(v))return;
        running=true;
        try {
            const proc=Gio.Subprocess.new([path,'set','--scroll-vertical',String(v[0]),'--scroll-horizontal',String(v[1])],
                Gio.SubprocessFlags.STDOUT_SILENCE);
            proc.wait_check_async(null,(p,r)=>{
                try { p.wait_check_finish(r);last=String(v); } catch(e){console.warn(e.message);}
                running=false;apply();
            });
        } catch(e){running=false;console.warn(e.message);}
    }
    function update(){
        if (!s.get_boolean("scroll") && !last && !running && !timeout) return;
        if(timeout)GLib.Source.remove(timeout);
        timeout=GLib.timeout_add_once(GLib.PRIORITY_DEFAULT,120,()=>{
            timeout=0;
            const rules=JSON.parse(s.get_string('scroll-rules'));
            const w=global.display.focus_window;
            const keys=[tracker.focus_app?.get_id()?.replace(/\.desktop$/,''),w?.get_wm_class(),w?.get_wm_class_instance()];
            const v=keys.map(k=>rules[k]||rules[k?.toLowerCase()]).find(Boolean)??rules['*']??[0.3,1];
            queued=alive&&s.get_boolean('scroll')?v:[1,1];
            apply();
        });
    }
    for(const [obj,key] of [[global.display,'notify::focus-window'],[s,'changed::scroll-rules'],[s,'changed::scroll']]){
        const id=obj.connect(key,update);
        clean.push(()=>obj.disconnect(id));
    }
    clean.push(()=>{
        alive=false;
        if(timeout)GLib.Source.remove(timeout);
        if(last||running){queued=[1,1];apply();}
    });
    update();
}
