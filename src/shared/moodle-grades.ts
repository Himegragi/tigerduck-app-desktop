export interface MoodleGrade {
  id: number;
  name: string;
  grade: string;
  maximum?: number;
}

export interface MoodleGradeReport {
  items: MoodleGrade[];
  total?: MoodleGrade;
}
