"""Regression assertions for the frozen historical study. Run with Python 3.9 or later."""
import os, unittest, json
from pathlib import Path
import experiment as e
import replay as r
from diagnostic import opposite_role

class TestReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.chdir(r.BASE)
        cls.runlog,cls.rows=r.run()
    def test_paper_isolation(self):
        self.assertEqual(len(self.rows),60)
        self.assertEqual(len({row['id'] for row in self.rows}),60)
        for paper,fold in self.runlog['folds'].items():
            self.assertNotIn(paper,fold['train_papers'])
            excluded={x['id'] for x in self.rows if x['paper']==paper}
            self.assertEqual(len(excluded),20)
            for _,steps in fold['search'].values():
                for step in steps:
                    for k in ('fixed','broken','new_false_support'):
                        self.assertFalse(excluded.intersection(step[k]))
    def test_counts_from_decisions(self):
        for name,metrics in self.runlog['metrics'].items():
            chosen=[x['decisions'][name] for x in self.rows]
            self.assertEqual(metrics['joint'],sum(p['joint'] for p in chosen))
            self.assertEqual(metrics['calls'],sum(p['called'] for p in chosen))
            self.assertEqual(metrics['false_support'],sum(x['truth']!='支持' and p['label']=='支持' for x,p in zip(self.rows,chosen)))
            self.assertEqual(metrics['evidence'],sum(x['truth']!='证据不足' and p['evidence']==x['expected'] for x,p in zip(self.rows,chosen)))
    def test_no_overselling(self):
        self.assertEqual(self.runlog['oracle']['multi']['cascade_only'],['D06'])
        self.assertEqual(self.runlog['oracle']['given']['cascade_only'],['J04','J05','J06'])
        self.assertEqual(self.runlog['metrics']['p50']['false_ids'],['D06'])
        self.assertEqual(self.runlog['metrics']['p50']['joint'],50)
    def test_budget(self):
        for f in self.runlog['folds'].values():
            self.assertEqual(f['search']['adaptive'],f['search']['fixed'])
            self.assertEqual(len(f['search']['fixed'][1]),4)
            self.assertEqual(len(f['search']['grid'][1]),9)
        self.assertTrue(all(x['decisions']['adaptive']==x['decisions']['fixed'] for x in self.rows))
    def test_answerable_cannot_win_by_abstaining(self):
        for x in self.rows:
            for p in x['decisions'].values():
                if x['truth']!='证据不足' and p['label']=='证据不足':
                    self.assertFalse(p['joint'])
    def test_score_policy(self):
        for x in self.rows:
            self.assertEqual(x['decisions']['p50']['called'],x['unlinked'] and x['score']>=.5)
            self.assertFalse(set(x['features']) & {'id','group','expected','paper','truth','gold','label'})
    def test_role_diagnostic(self):
        t=e.read_tables()
        claim='ReCoRD 的 F1 上，大号 RoBERTa 比作者主推的解耦注意力大模型高。'
        good=('de2','RoBERTa-large','DeBERTa-large','ReCoRD F1')
        self.assertFalse(opposite_role(claim,good,t))
        self.assertTrue(opposite_role(claim,(good[0],good[2],good[1],good[3]),t))
        self.assertFalse(opposite_role('该模型比基线高。',good,t))

if __name__=='__main__':unittest.main()
