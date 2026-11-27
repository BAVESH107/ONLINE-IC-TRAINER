// ============================================================
// DIGITAL IC TRAINER - logic simulator
// Supports 7408, 7432, 7404, 7400, 7402, 7486, 74266 and 7474.
// ============================================================

const BACKEND_URL = "https://ic-trainer-backend.vercel.app/api/check-circuit";

const state = {
    inputs: {1:0,2:0,3:0,4:0,5:0,6:0,7:0,8:0,clk:0},
    outputs: {1:0,2:0,3:0,4:0,5:0,6:0,7:0,8:0},
    ics: {},
    wires: [],
    memory: {},
    clockLevels: {}
};

const gateDefinitions = {
    '7408':  [[3,1,2,'AND'], [6,4,5,'AND'], [8,9,10,'AND'], [11,12,13,'AND']],
    '7432':  [[3,1,2,'OR'],  [6,4,5,'OR'],  [8,9,10,'OR'],  [11,12,13,'OR']],
    '7400':  [[3,1,2,'NAND'],[6,4,5,'NAND'],[8,9,10,'NAND'],[11,12,13,'NAND']],
    '7402':  [[1,2,3,'NOR'],[4,5,6,'NOR'],[10,8,9,'NOR'],[13,11,12,'NOR']],
    '7486':  [[3,1,2,'XOR'],[6,4,5,'XOR'],[8,9,10,'XOR'],[11,12,13,'XOR']],
    '74266': [[3,1,2,'XNOR'],[6,4,5,'XNOR'],[8,9,10,'XNOR'],[11,12,13,'XNOR']],
    '7404':  [[2,1,null,'NOT'],[4,3,null,'NOT'],[6,5,null,'NOT'],
              [8,9,null,'NOT'],[10,11,null,'NOT'],[12,13,null,'NOT']],
    '7474': [
        [5,2,3,'DFF',4,1,6],
        [9,12,11,'DFF',10,13,8]
    ]
};

let isDrawingWire = false;
let startNode = null;
let tempPath = null;
let draggedICType = null;

const svg = document.getElementById("wireLayer");
const mainArea = document.querySelector(".main-area");
const inRow = document.getElementById("inputRow");
const outRow = document.getElementById("outputRow");

// ------------------------- I/O creation -------------------------

for (let i = 1; i <= 8; i++) {
    inRow.insertAdjacentHTML("beforeend",
        `<div class="io-item"><div class="io-label">IN${i}</div>
         <div class="io-pin switch" id="sw-${i}" data-type="switch" data-id="${i}">0</div></div>`);
    outRow.insertAdjacentHTML("beforeend",
        `<div class="io-item"><div class="io-label">OUT${i}</div>
         <div class="io-pin led" id="led-${i}" data-type="led" data-id="${i}"></div></div>`);
}

inRow.insertAdjacentHTML("beforeend",
    `<div class="io-item"><div class="io-label" style="color:var(--accent);font-weight:bold;">CLK</div>
     <div class="io-pin switch" id="sw-clk" data-type="clock" data-id="clk"
     style="border-color:var(--accent);color:var(--accent);">0</div></div>`);

function setInputDisplay(id, value) {
    const el = document.getElementById(id === 'clk' ? 'sw-clk' : `sw-${id}`);
    if (!el) return;
    el.textContent = value;
    el.classList.toggle('on', value === 1);
}

function toggleInput(id) {
    state.inputs[id] = state.inputs[id] ? 0 : 1;
    setInputDisplay(id, state.inputs[id]);
    solveCircuit();
}

document.getElementById('sw-clk').addEventListener('click', () => {
    if (!isDrawingWire) toggleInput('clk');
});

document.querySelectorAll('.io-pin').forEach(pin => {
    attachWireEvents(pin);
    if (pin.dataset.type === 'switch') {
        pin.addEventListener('click', () => {
            if (!isDrawingWire) toggleInput(pin.dataset.id);
        });
    }
});

// ------------------------- UI controls -------------------------

document.getElementById("toggleWiresBtn").addEventListener("click", e => {
    svg.classList.toggle("hidden-wires");
    e.target.textContent = svg.classList.contains("hidden-wires") ? "Show Wires" : "Hide Wires";
});

document.getElementById("clearWiresBtn").addEventListener("click", () => {
    document.querySelectorAll(".wire").forEach(w => w.remove());
    state.wires = [];
    state.memory = {};
    state.clockLevels = {};
    solveCircuit();
});

// ------------------------- IC placement -------------------------

const isTouchDevice = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;

window.allowDrop = function(e) { e.preventDefault(); };

window.dragIC = function(e) {
    draggedICType = e.currentTarget.dataset.type;
    if (e.dataTransfer) e.dataTransfer.setData("text", draggedICType);
};

window.dropIC = function(e) {
    e.preventDefault();
    const slot = e.currentTarget;
    const type = e.dataTransfer?.getData("text") || draggedICType;
    if (type && !slot.classList.contains('dropped')) createICInSlot(slot, type);
};

document.querySelectorAll('.ic-drag').forEach(ic => {
    if (isTouchDevice) {
        ic.addEventListener('click', () => {
            draggedICType = ic.dataset.type;
            document.querySelectorAll('.ic-drag').forEach(item => item.classList.remove('selected'));
            ic.classList.add('selected');
        });
    } else {
        ic.addEventListener('dragstart', e => {
            draggedICType = ic.dataset.type;
            e.dataTransfer.setData("text", draggedICType);
        });
    }
});

document.querySelectorAll('.ic-slot').forEach(slot => {
    if (isTouchDevice) {
        slot.addEventListener('click', () => {
            if (draggedICType && !slot.classList.contains('dropped')) {
                createICInSlot(slot, draggedICType);
                draggedICType = null;
                document.querySelectorAll('.ic-drag').forEach(item => item.classList.remove('selected'));
            }
        });
    } else {
        slot.addEventListener('dragover', e => e.preventDefault());
        slot.addEventListener('drop', e => {
            e.preventDefault();
            const type = e.dataTransfer?.getData("text") || draggedICType;
            if (type && !slot.classList.contains('dropped')) createICInSlot(slot, type);
        });
    }
});

function createICInSlot(slot, type) {
    const slotId = String(slot.dataset.slot);
    if (!gateDefinitions[type]) return;

    slot.classList.add('dropped');
    slot.innerHTML = '';

    const icBody = document.createElement('div');
    icBody.className = 'ic-body';
    icBody.addEventListener('dblclick', () => removeIC(slot, slotId));

    let lastTouch = 0;
    icBody.addEventListener('touchend', e => {
        const now = Date.now();
        if (now - lastTouch < 300) {
            e.preventDefault();
            removeIC(slot, slotId);
        }
        lastTouch = now;
    });

    icBody.innerHTML = `<div class="ic-notch"></div><div class="ic-title">${type}</div>
        <div id="slot-${slotId}-pins" style="display:flex;flex-direction:column;height:100%;justify-content:space-between;"></div>`;
    slot.appendChild(icBody);

    const pinContainer = document.getElementById(`slot-${slotId}-pins`);
    for (let i = 0; i < 7; i++) {
        const row = document.createElement('div');
        row.className = 'pin-row';
        row.innerHTML = `
          <div class="pin left" id="ic-${slotId}-pin-${1+i}" data-type="ic" data-slot="${slotId}" data-pin="${1+i}"><span class="pin-label">${1+i}</span></div>
          <div class="pin right" id="ic-${slotId}-pin-${14-i}" data-type="ic" data-slot="${slotId}" data-pin="${14-i}"><span class="pin-label">${14-i}</span></div>`;
        pinContainer.appendChild(row);
    }

    pinContainer.querySelectorAll('.pin').forEach(attachWireEvents);
    state.ics[slotId] = {type};
    state.clockLevels = {};
    solveCircuit();
}

function removeIC(slot, slotId) {
    state.wires = state.wires.filter(w => {
        const touches = (w.from.type === 'ic' && String(w.from.slot) === slotId) ||
                        (w.to.type === 'ic' && String(w.to.slot) === slotId);
        if (touches) w.path.remove();
        return !touches;
    });
    slot.classList.remove('dropped');
    slot.innerHTML = `<span class="slot-text">Slot ${slotId}</span>`;
    delete state.ics[slotId];
    state.memory = {};
    state.clockLevels = {};
    solveCircuit();
}

// ------------------------- Wire drawing -------------------------

function attachWireEvents(el) {
    if (isTouchDevice) el.addEventListener('touchstart', startWireTouch, {passive:false});
    else el.addEventListener('mousedown', startWireMouse);
}

function startWireMouse(e) {
    if (e.button === 0) {
        e.stopPropagation();
        beginDrawing(e.target.closest('.pin, .io-pin'));
    }
}

function startWireTouch(e) {
    e.preventDefault();
    beginDrawing(e.target.closest('.pin, .io-pin'));
}

function nodeFromElement(el) {
    return {
        element: el,
        type: el.dataset.type,
        id: el.dataset.id || '',
        slot: el.dataset.slot || '',
        pin: el.dataset.pin || '',
        rect: el.getBoundingClientRect()
    };
}

function beginDrawing(el) {
    if (!el) return;
    isDrawingWire = true;
    startNode = nodeFromElement(el);
    tempPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    tempPath.setAttribute("class", "wire");
    tempPath.setAttribute("style", "stroke:var(--accent);pointer-events:none;");
    svg.appendChild(tempPath);
}

document.addEventListener(isTouchDevice ? 'touchmove' : 'mousemove', e => {
    if (!isDrawingWire) return;
    if (isTouchDevice) e.preventDefault();
    const x = isTouchDevice ? e.touches[0].clientX : e.clientX;
    const y = isTouchDevice ? e.touches[0].clientY : e.clientY;
    drawPath(tempPath, startNode.rect, {left:x,top:y,width:0,height:0});
}, {passive:false});

document.addEventListener(isTouchDevice ? 'touchend' : 'mouseup', e => {
    if (!isDrawingWire) return;
    isDrawingWire = false;

    const x = isTouchDevice ? e.changedTouches[0].clientX : e.clientX;
    const y = isTouchDevice ? e.changedTouches[0].clientY : e.clientY;
    const target = document.elementFromPoint(x,y)?.closest('.pin, .io-pin');

    if (target && target !== startNode.element) {
        const endNode = nodeFromElement(target);
        drawPath(tempPath, startNode.rect, endNode.rect);
        tempPath.setAttribute("style", "");

        const wire = {from:startNode,to:endNode,path:tempPath};
        state.wires.push(wire);

        let lastTouch = 0;
        if (!isTouchDevice) {
            tempPath.addEventListener('dblclick', ev => {
                ev.stopPropagation();
                deleteWire(wire);
            });
        } else {
            tempPath.addEventListener('touchend', ev => {
                const now = Date.now();
                if (now-lastTouch < 300) {
                    ev.stopPropagation();
                    deleteWire(wire);
                }
                lastTouch = now;
            });
        }
        solveCircuit();
    } else {
        tempPath.remove();
    }

    startNode = null;
    tempPath = null;
});

function drawPath(path, startRect, endRect) {
    const r = mainArea.getBoundingClientRect();
    const sx = startRect.left-r.left+startRect.width/2+mainArea.scrollLeft;
    const sy = startRect.top-r.top+startRect.height/2+mainArea.scrollTop;
    const ex = endRect.left-r.left+endRect.width/2+mainArea.scrollLeft;
    const ey = endRect.top-r.top+endRect.height/2+mainArea.scrollTop;
    const dx = Math.abs(ex-sx)*0.5;
    path.setAttribute("d", `M ${sx} ${sy} C ${sx+dx} ${sy}, ${ex-dx} ${ey}, ${ex} ${ey}`);
}

function deleteWire(wire) {
    wire.path.remove();
    state.wires = state.wires.filter(w => w !== wire);
    solveCircuit();
}

// ------------------------- Netlist construction -------------------------

function pinKey(node) {
    return `${node.type}|${node.slot || ''}|${node.pin || ''}|${node.id || ''}`;
}

function buildNets() {
    const parent = new Map();

    function find(x) {
        if (!parent.has(x)) parent.set(x,x);
        if (parent.get(x) !== x) parent.set(x,find(parent.get(x)));
        return parent.get(x);
    }

    function union(a,b) {
        const ra=find(a), rb=find(b);
        if (ra!==rb) parent.set(ra,rb);
    }

    state.wires.forEach(w => union(pinKey(w.from),pinKey(w.to)));

    const nets = new Map();

    function add(node) {
        const k=pinKey(node), root=find(k);
        if (!nets.has(root)) nets.set(root,[]);
        nets.get(root).push(node);
    }

    state.wires.forEach(w => {
        add(w.from);
        add(w.to);
    });

    return {find,nets};
}

function getAllGates() {
    const all=[];

    Object.entries(state.ics).forEach(([slot,ic]) => {
        (gateDefinitions[ic.type] || []).forEach(def => {
            all.push({
                slot:String(slot),
                type:ic.type,
                out:def[0],
                a:def[1],
                b:def[2],
                operation:def[3],
                pre:def[4],
                clr:def[5],
                qbar:def[6],
                key:pinKey({type:'ic',slot:String(slot),pin:String(def[0])}),
                qbarKey:def[6] ? pinKey({type:'ic',slot:String(slot),pin:String(def[6])}) : null
            });
        });
    });

    return all;
}

function evaluateLogic(op,a,b) {
    a=Number(!!a);
    b=Number(!!b);

    switch(op) {
        case 'AND': return a & b;
        case 'OR': return a | b;
        case 'NAND': return Number(!(a & b));
        case 'NOR': return Number(!(a | b));
        case 'XOR': return a ^ b;
        case 'XNOR': return Number(a === b);
        case 'NOT': return Number(!a);
        default: return 0;
    }
}
// ------------------------- Circuit solver -------------------------
// Each 7474 has its own clock history. The simulator detects rising
// edges independently, including cascaded clock edges.

function solveCircuit() {
    const {find,nets}=buildNets();
    const gates=getAllGates();
    const values={};
    const dffs=gates.filter(g=>g.operation==='DFF');

    gates.forEach(g => {
        values[g.key] = state.memory[g.key] ?? 0;
        if (g.operation==='DFF' && g.qbarKey) {
            values[g.qbarKey] = state.memory[g.qbarKey] ?? (values[g.key] ? 0 : 1);
        }
    });

    function netNodes(node) {
        const root=find(pinKey(node));
        return nets.get(root) || [];
    }

    function getNetValue(node, floatingDefault=0) {
        const nodes=netNodes(node);
        if (!nodes.length) return floatingDefault;

        let result=0;
        for (const n of nodes) {
            if (n.type==='switch') result |= state.inputs[n.id] || 0;
            else if (n.type==='clock') result |= state.inputs.clk || 0;
            else if (n.type==='ic') {
                const k=pinKey(n);
                if (Object.prototype.hasOwnProperty.call(values,k)) result |= values[k];
            }
        }
        return result ? 1 : 0;
    }

    function pin(slot,p) {
        return {type:'ic',slot:String(slot),pin:String(p)};
    }

    function settleCombinational() {
        let changed=true, pass=0;
        while (changed && pass<200) {
            changed=false;
            pass++;

            for (const g of gates) {
                if (g.operation==='DFF') continue;

                const a=getNetValue(pin(g.slot,g.a));
                const b=(g.b===null) ? 0 : getNetValue(pin(g.slot,g.b));
                const next=evaluateLogic(g.operation,a,b);

                if (values[g.key]!==next) {
                    values[g.key]=next;
                    changed=true;
                }
            }
        }

        if (changed) console.warn('Combinational loop did not settle; check feedback wiring.');
    }

    function applyAsyncControls() {
        let changed=false;

        for (const g of dffs) {
            const pre=getNetValue(pin(g.slot,g.pre),1);
            const clr=getNetValue(pin(g.slot,g.clr),1);

            let q=values[g.key] ?? 0;

            if (pre===0 && clr===0) q=1;
            else if (clr===0) q=0;
            else if (pre===0) q=1;

            if (q!==values[g.key]) {
                values[g.key]=q;
                values[g.qbarKey]=(pre===0 && clr===0) ? 1 : (q?0:1);
                changed=true;
            }
        }

        return changed;
    }

    settleCombinational();
    applyAsyncControls();
    settleCombinational();

    for (const g of dffs) {
        if (!(g.key in state.clockLevels)) {
            state.clockLevels[g.key]=getNetValue(pin(g.slot,g.b));
        }
    }

    let events=0;

    while (events<100) {
        settleCombinational();
        applyAsyncControls();
        settleCombinational();

        const triggered=[];

        for (const g of dffs) {
            const clk=getNetValue(pin(g.slot,g.b));
            const previous=state.clockLevels[g.key] ?? clk;

            state.clockLevels[g.key]=clk;

            if (previous===0 && clk===1) triggered.push(g);
        }

        if (!triggered.length) break;

        const updates=[];

        for (const g of triggered) {
            const pre=getNetValue(pin(g.slot,g.pre),1);
            const clr=getNetValue(pin(g.slot,g.clr),1);
            const d=getNetValue(pin(g.slot,g.a));

            if (pre===0 && clr===0) updates.push({g,q:1,qbar:1});
            else if (clr===0) updates.push({g,q:0,qbar:1});
            else if (pre===0) updates.push({g,q:1,qbar:0});
            else updates.push({g,q:d,qbar:d?0:1});
        }

        for (const u of updates) {
            values[u.g.key]=u.q;
            values[u.g.qbarKey]=u.qbar;
            state.memory[u.g.key]=u.q;
            state.memory[u.g.qbarKey]=u.qbar;
        }

        events++;
    }

    if (events>=100) {
        console.warn('Sequential event limit reached; possible oscillating clock feedback.');
    }

    settleCombinational();
    applyAsyncControls();
    settleCombinational();

    gates.forEach(g => {
        state.memory[g.key]=values[g.key] ?? 0;
    });

    dffs.forEach(g => {
        state.memory[g.qbarKey]=values[g.qbarKey] ?? 1;
    });

    for (let i=1;i<=8;i++) {
        const value=getNetValue({type:'led',id:String(i),slot:'',pin:''});
        state.outputs[i]=value;

        const led=document.getElementById(`led-${i}`);
        if (led) led.classList.toggle('on',value===1);
    }
}

// ------------------------- Connection list -------------------------

document.getElementById('netlistBtn').addEventListener('click', () => {
    if (!state.wires.length) return alert("No wires connected yet!");

    const modal=document.getElementById('ttModal');
    const body=document.getElementById('ttModalBody');

    document.getElementById('ttModalTitle').textContent="🔌 Connection List";
    modal.style.display='flex';

    const map=new Map();

    state.wires.forEach(w => {
        const a=formatNode(w.from);
        const b=formatNode(w.to);

        if (!map.has(a)) map.set(a,[]);
        if (!map.has(b)) map.set(b,[]);

        map.get(a).push(b);
        map.get(b).push(a);
    });

    let html=`<div style="font-family:'JetBrains Mono',monospace;font-size:.85rem;line-height:1.6;">`;

    [...map.keys()].sort().forEach(k => {
        html+=`<div style="padding:6px 0;border-bottom:1px solid #333;">
            <span style="color:var(--accent);font-weight:bold;">${k}</span>
            <span style="color:var(--muted);margin:0 8px;">➜</span>
            <span style="color:#e7e9eb;">${[...new Set(map.get(k))].join(', ')}</span>
        </div>`;
    });

    body.innerHTML=html+'</div>';
});

function formatNode(n) {
    if (n.type==='switch') return `IN${n.id}`;
    if (n.type==='clock') return 'CLK';
    if (n.type==='led') return `OUT${n.id}`;
    if (n.type==='ic') return `Slot ${n.slot} (${state.ics[n.slot]?.type || 'IC'}) Pin ${n.pin}`;
    return 'Unknown';
}

// ------------------------- Save / load -------------------------

const saveBtn=document.getElementById('saveProjectBtn');
const loadSelect=document.getElementById('loadProjectSelect');

function updateLoadDropdown() {
    const projects=JSON.parse(localStorage.getItem('icTrainerProjects') || '{}');

    loadSelect.innerHTML='<option value="">-- Load Project --</option>';

    Object.keys(projects).forEach(name => {
        const option=document.createElement('option');
        option.value=name;
        option.textContent=name;
        loadSelect.appendChild(option);
    });
}

updateLoadDropdown();

saveBtn.addEventListener('click', () => {
    const name=prompt("Enter a name for this circuit:");
    if (!name) return;

    const data={
        ics:state.ics,
        wires:state.wires.map(w => ({
            from:{type:w.from.type,id:w.from.id,slot:w.from.slot,pin:w.from.pin},
            to:{type:w.to.type,id:w.to.id,slot:w.to.slot,pin:w.to.pin}
        }))
    };

    const projects=JSON.parse(localStorage.getItem('icTrainerProjects') || '{}');
    projects[name]=data;

    localStorage.setItem('icTrainerProjects',JSON.stringify(projects));
    updateLoadDropdown();

    alert(`Project "${name}" saved successfully!`);
});

loadSelect.addEventListener('change',e => {
    const name=e.target.value;
    if (!name) return;

    const projects=JSON.parse(localStorage.getItem('icTrainerProjects') || '{}');
    const data=projects[name];
    if (!data) return;

    document.querySelectorAll('.wire').forEach(w=>w.remove());

    document.querySelectorAll('.ic-slot').forEach(slot=>{
        slot.classList.remove('dropped');
        slot.innerHTML=`<span class="slot-text">Slot ${slot.dataset.slot}</span>`;
    });

    state.wires=[];
    state.ics={};
    state.memory={};
    state.clockLevels={};

    Object.entries(data.ics || {}).forEach(([slotId,ic])=>{
        const slot=document.querySelector(`.ic-slot[data-slot="${slotId}"]`);
        if (slot) createICInSlot(slot,ic.type);
    });

    setTimeout(()=>{
        (data.wires || []).forEach(saved=>{
            const fromEl=document.getElementById(getPinId(saved.from));
            const toEl=document.getElementById(getPinId(saved.to));

            if (!fromEl || !toEl) return;

            const fromRect=fromEl.getBoundingClientRect();
            const toRect=toEl.getBoundingClientRect();

            const path=document.createElementNS("http://www.w3.org/2000/svg","path");
            path.setAttribute("class","wire");
            svg.appendChild(path);

            drawPath(path,fromRect,toRect);

            const wire={
                from:{element:fromEl,...saved.from,rect:fromRect},
                to:{element:toEl,...saved.to,rect:toRect},
                path
            };

            state.wires.push(wire);

            path.addEventListener('dblclick',ev=>{
                ev.stopPropagation();
                deleteWire(wire);
            });
        });

        solveCircuit();
        alert(`Project "${name}" loaded!`);
        loadSelect.value='';
    },100);
});

function getPinId(n) {
    if (n.type==='switch') return `sw-${n.id}`;
    if (n.type==='clock') return 'sw-clk';
    if (n.type==='led') return `led-${n.id}`;
    if (n.type==='ic') return `ic-${n.slot}-pin-${n.pin}`;
    return '';
}

// ------------------------- AI circuit checker -------------------------

document.getElementById('checkCircuitBtn').addEventListener('click',async()=>{
    const expr=document.getElementById('targetExpr').value.trim().toUpperCase();

    if (!expr) return alert("Please enter a target expression first!");

    if (!state.wires.some(w=>w.from.type==='led' || w.to.type==='led')) {
        return alert("Connect a wire to an Output LED before testing!");
    }

    const btn=document.getElementById('checkCircuitBtn');
    const modal=document.getElementById('aiModal');
    const title=document.getElementById('aiModalTitle');
    const body=document.getElementById('aiModalBody');

    btn.textContent="Testing...";
    btn.disabled=true;
    modal.style.display='flex';

    title.textContent="Running 256 Tests...";
    body.textContent="Checking all input combinations...";

    let clean=expr.split('=').pop().trim();

    clean=clean.replace(/\./g,' && ')
               .replace(/\+/g,' || ')
               .replace(/([A-H])(?=[A-H(])/g,'$1 && ')
               .replace(/([A-H])\(/g,'$1 && (');

    let failure=null;

    const originalInputs={...state.inputs};
    const originalMemory={...state.memory};
    const originalClockLevels={...state.clockLevels};

    try {
        for (let i=0;i<256;i++) {
            const bits=i.toString(2).padStart(8,'0');

            for(let j=0;j<8;j++) {
                state.inputs[j+1]=Number(bits[j]);
            }

            state.inputs.clk=0;
            state.clockLevels={};
            state.memory={};

            solveCircuit();

            const actual=state.outputs[1];

            let expected;

            try {
                expected=new Function('A','B','C','D','E','F','G','H',
                    `return (${clean}) ? 1 : 0;`)(
                    state.inputs[1],state.inputs[2],state.inputs[3],state.inputs[4],
                    state.inputs[5],state.inputs[6],state.inputs[7],state.inputs[8]
                );
            } catch(err) {
                throw new Error("Invalid Boolean expression. Example: AB + C or A.B + C");
            }

            if (actual!==expected) {
                failure={bits,expected,actual};
                break;
            }
        }
    } catch(err) {
        title.textContent="Expression Error";
        body.textContent=err.message;

        btn.textContent="Check Wiring";
        btn.disabled=false;

        Object.assign(state.inputs,originalInputs);
        state.memory=originalMemory;
        state.clockLevels=originalClockLevels;

        solveCircuit();
        return;
    }

    Object.assign(state.inputs,originalInputs);
    state.memory=originalMemory;
    state.clockLevels=originalClockLevels;

    solveCircuit();

    if (!failure) {
        title.textContent="✅ Success!";
        body.textContent="Your circuit matches the expression for all tested input combinations.";

        btn.textContent="Check Wiring";
        btn.disabled=false;
        return;
    }

    title.textContent="❌ Circuit Failed";
    body.innerHTML=`Failed at inputs ${failure.bits}. Expected ${failure.expected}, got ${failure.actual}.`;

    try {
        const wiring=state.wires.map(w=>`${formatNode(w.from)} -> ${formatNode(w.to)}`).join('\n');
        const ics=Object.keys(state.ics).map(s=>`Slot ${s}: ${state.ics[s].type}`).join('\n');

        const promptText=`You are a digital logic tutor. Target: "${expr}". Failed at inputs ${failure.bits}. Expected ${failure.expected}; actual ${failure.actual}. ICs:\n${ics}\nWires:\n${wiring}\nExplain the likely wiring error in under 40 words.`;

        const response=await fetch(BACKEND_URL,{
            method:'POST',
            headers:{'Content-Type':'application/json'},
            body:JSON.stringify({systemPrompt:promptText})
        });

        const data=await response.json();

        if (data.error) {
            body.innerHTML+=`<br><br><span class="error-text">Backend Error: ${data.error}</span>`;
        } else {
            const reply=data.choices?.[0]?.message?.content || "No explanation returned.";

            const box=document.createElement('div');
            box.style.cssText="background:rgba(109,168,153,.1);padding:10px;border-left:3px solid var(--accent);font-size:.85rem;";

            const strong=document.createElement('b');
            strong.textContent="AI Tutor: ";

            box.append(strong,document.createTextNode(reply));
            body.append(document.createElement('br'),document.createElement('br'),box);

            state.wires.forEach(w=>{
                w.path.classList.add('error-flash');
                setTimeout(()=>w.path.classList.remove('error-flash'),3000);
            });
        }
    } catch(err) {
        body.innerHTML+=`<br><br><span class="error-text">Network Error: ${err.message}</span>`;
    } finally {
        btn.textContent="Check Wiring";
        btn.disabled=false;
    }
});

// Initial display / initial solve
solveCircuit();